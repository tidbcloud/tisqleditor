import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  appendFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  inspectTarball,
  packageNames,
  verifyRelease,
  publishRelease,
  createReleases
} from './release-packages.mjs'

process.env.LC_ALL = 'C'
const sha = 'a'.repeat(40)
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const require = createRequire(import.meta.url)
// YAML is already part of the locked ESLint development toolchain, never a publisher dependency.
const yaml = createRequire(require.resolve('eslint'))('js-yaml')
function archive(directory, name, metadata = {}) {
  const folder = mkdtempSync(join(directory, 'pack-'))
  mkdirSync(join(folder, 'package', 'dist'), { recursive: true })
  writeFileSync(
    join(folder, 'package', 'dist', 'index.js'),
    'throw new Error("archive code must never run during publication")'
  )
  writeFileSync(
    join(folder, 'package', 'package.json'),
    JSON.stringify({ name, version: '1.2.3', ...metadata })
  )
  const file = name.slice(1).replace('/', '-') + '-1.2.3.tgz'
  execFileSync('tar', ['-czf', join(directory, file), '-C', folder, 'package'])
  rmSync(folder, { recursive: true })
  return {
    name,
    version: '1.2.3',
    filename: file,
    sha256: createHash('sha256')
      .update(readFileSync(join(directory, file)))
      .digest('hex')
  }
}
async function fixture(callback) {
  const directory = mkdtempSync(join(tmpdir(), 'tisql-release-'))
  const packages = [...packageNames].map((name) => archive(directory, name))
  const manifest = { sourceSha: sha, packages }
  const save = () =>
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify(manifest))
  save()
  try {
    return await callback({ directory, packages, manifest, save })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test('workflow isolates build/version from npm secrets and pins every action to a commit', () => {
  const workflow = yaml.load(
    readFileSync(join(root, '.github/workflows/release.yaml'), 'utf8')
  )
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  for (const [name, job] of Object.entries(workflow.jobs)) {
    for (const step of job.steps) {
      if (step.uses) assert.match(step.uses, /^[\w/-]+@[a-f0-9]{40}$/)
      if (name !== 'publish')
        assert.doesNotMatch(
          JSON.stringify(step),
          /NPM_PUBLISH_TOKEN|NPM_REG_PUBLISH_TOKEN|NODE_AUTH_TOKEN|NPM_TOKEN/
        )
      if (step.uses?.startsWith('actions/checkout@'))
        assert.equal(step.with['persist-credentials'], false)
      if (step.run?.includes('pnpm install'))
        assert.match(step.run, /--frozen-lockfile --ignore-scripts/)
    }
  }
  const publish = workflow.jobs.publish
  assert.equal(publish.environment, 'npm-publish')
  assert.deepEqual(publish.permissions, { contents: 'write' })
  assert.equal(publish.needs, 'build')
  assert.doesNotMatch(
    JSON.stringify(publish.steps),
    /pnpm|npm install|npm ci|node_modules|changesets\/action/
  )
  const credentials = publish.steps.filter((step) => step.env?.NODE_AUTH_TOKEN)
  assert.equal(credentials.length, 1)
  assert.equal(
    credentials[0].env.NODE_AUTH_TOKEN,
    '${{ secrets.NPM_PUBLISH_TOKEN }}'
  )
  assert.match(credentials[0].run, /release-packages.mjs publish/)
  assert.ok(
    publish.steps.findIndex((step) => step.run?.includes(' verify ')) <
      publish.steps.indexOf(credentials[0])
  )
  assert.equal(
    workflow.jobs.version.steps.find((step) =>
      step.uses?.startsWith('changesets/action@')
    ).with.publish,
    undefined
  )
})

test('accepts only a complete commit-bound inventory of built, approved packages', async () => {
  await fixture(({ directory, manifest, save }) => {
    assert.equal(verifyRelease(directory, sha).length, packageNames.size)
    assert.throws(() => verifyRelease(directory, 'b'.repeat(40)), /mismatch/)
    manifest.packages[0].filename = '../outside.tgz'
    save()
    assert.throws(() => verifyRelease(directory, sha), /inventory/)
  })
})

test('rejects tampering and duplicate or missing inventory entries', async () => {
  await fixture(({ directory, manifest, save }) => {
    const original = manifest.packages[1]
    manifest.packages[1] = manifest.packages[0]
    save()
    assert.throws(() => verifyRelease(directory, sha), /inventory/)
    manifest.packages[1] = original
    manifest.packages.pop()
    save()
    assert.throws(() => verifyRelease(directory, sha), /inventory/)
  })
  await fixture(({ directory, packages }) => {
    appendFileSync(join(directory, packages[0].filename), 'tampered')
    assert.throws(() => verifyRelease(directory, sha), /digest/)
  })
})

test('refuses lifecycle hooks, registry overrides and unresolved workspace dependencies as data', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tisql-release-'))
  try {
    for (const metadata of [
      { scripts: { prepublishOnly: 'node steal-token.js' } },
      { scripts: { prepare: 'node steal-token.js' } },
      { publishConfig: { registry: 'https://attacker.test/' } },
      { publishConfig: { ignoreScripts: false } },
      { dependencies: { anything: 'workspace:^' } },
      { private: true }
    ]) {
      const item = archive(directory, [...packageNames][0], metadata)
      assert.throws(() => inspectTarball(join(directory, item.filename)))
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('publishes only prebuilt tarballs with an absolute trusted npm, ignored scripts and private config', async () => {
  await fixture(async ({ directory, packages }) => {
    const calls = []
    const resultFile = join(directory, 'published.json')
    const token = 'synthetic-publication-token'
    let sandbox
    const result = await publishRelease(directory, sha, resultFile, {
      token,
      fetch: async (url) => {
        const item = packages.find(
          (item) =>
            decodeURIComponent(new URL(url).pathname.split('/')[1]) ===
            item.name
        )
        return item === packages[0]
          ? new Response('', { status: 404 })
          : Response.json({ name: item.name, version: item.version })
      },
      run: (command, args, options) => {
        calls.push({ command, args })
        sandbox = options.cwd
        assert.equal(command, join(dirname(process.execPath), 'npm'))
        assert.equal(args[0], 'publish')
        assert.equal(args[1], join(directory, packages[0].filename))
        assert.ok(args.includes('--ignore-scripts'))
        assert.ok(args.includes('--registry=https://registry.npmjs.org/'))
        assert.notEqual(options.cwd, root)
        const config = readFileSync(options.env.npm_config_userconfig, 'utf8')
        assert.match(config, /\$\{NODE_AUTH_TOKEN\}/)
        assert.equal(config.includes(token), false)
        assert.equal(options.env.npm_config_ignore_scripts, 'true')
      }
    })
    assert.equal(calls.length, 1)
    assert.equal(existsSync(sandbox), false)
    assert.deepEqual(result, {
      sourceSha: sha,
      packages: [{ name: packages[0].name, version: '1.2.3' }]
    })
    assert.equal(readFileSync(resultFile, 'utf8').includes(token), false)
  })
})

test('registry failures and absent environment credentials fail closed without invoking npm', async () => {
  await fixture(async ({ directory }) => {
    const result = join(directory, 'published.json')
    const run = () => assert.fail('npm must not run')
    await assert.rejects(
      publishRelease(directory, sha, result, { token: '', run }),
      /token missing/
    )
    await assert.rejects(
      publishRelease(directory, sha, result, {
        token: 'synthetic',
        run,
        fetch: async () => new Response('', { status: 503 })
      }),
      /lookup failed/
    )
  })
})

test('creates source-bound GitHub releases only from the publication result and skips existing tags', async () => {
  await fixture(async ({ directory, packages }) => {
    const file = join(directory, 'published.json')
    writeFileSync(
      file,
      JSON.stringify({ sourceSha: sha, packages: packages.slice(0, 1) })
    )
    const calls = []
    await createReleases(
      file,
      sha,
      'tidbcloud/tisqleditor',
      'synthetic',
      async (url, options) => {
        calls.push({ url, options })
        return new Response('', {
          status: options.method === 'POST' ? 201 : 404
        })
      }
    )
    assert.equal(calls.length, 3)
    assert.equal(JSON.parse(calls[2].options.body).target_commitish, sha)
    assert.equal(
      JSON.parse(calls[2].options.body).tag_name,
      `${packages[0].name}@1.2.3`
    )
    let lookups = 0
    await createReleases(
      file,
      sha,
      'tidbcloud/tisqleditor',
      'synthetic',
      async (_url, options) => {
        lookups++
        assert.equal(options.method, undefined)
        return new Response('', { status: 200 })
      }
    )
    assert.equal(lookups, 1)
    await assert.rejects(
      createReleases(
        file,
        sha,
        'tidbcloud/tisqleditor',
        'synthetic',
        async (url) =>
          url.includes('/git/ref/')
            ? Response.json({ object: { type: 'commit', sha: 'b'.repeat(40) } })
            : new Response('', { status: 404 })
      ),
      /another commit/
    )

    await assert.rejects(
      createReleases(
        file,
        'b'.repeat(40),
        'tidbcloud/tisqleditor',
        'synthetic'
      ),
      /Invalid/
    )
  })
})
