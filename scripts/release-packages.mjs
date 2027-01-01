import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Review additions here together with the environment's granular npm package grants.
export const packagePaths = [
  'packages/extensions/ai-widget',
  'packages/extensions/basic-setup',
  'packages/extensions/cur-sql-gutter',
  'packages/extensions/cur-sql',
  'packages/extensions/events',
  'packages/extensions/linters',
  'packages/extensions/save-helper',
  'packages/extensions/sql-autocomplete',
  'packages/extensions/sql-parser',
  'packages/extensions/themes',
  'packages/core',
  'packages/react',
  'packages/vue'
]
export const packageNames = new Set([
  ...[
    'ai-widget',
    'basic-setup',
    'cur-sql-gutter',
    'cur-sql',
    'events',
    'linters',
    'save-helper',
    'sql-autocomplete',
    'sql-parser',
    'themes'
  ].map((name) => `@tidbcloud/codemirror-extension-${name}`),
  '@tidbcloud/tisqleditor',
  '@tidbcloud/tisqleditor-react',
  '@tidbcloud/tisqleditor-vue'
])
const registry = 'https://registry.npmjs.org/'
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const shaPattern = /^[a-f0-9]{40}$/
const lifecycle = [
  'prepublish',
  'prepublishOnly',
  'prepare',
  'prepack',
  'postpack',
  'publish',
  'postpublish'
]
const digest = (buffer) => createHash('sha256').update(buffer).digest('hex')
const jsonFile = (file) => JSON.parse(readFileSync(file, 'utf8'))
function checkIdentity(name, version) {
  if (!packageNames.has(name) || !versionPattern.test(version))
    throw new Error('Unapproved release identity/version')
}

export function inspectTarball(file, run = execFileSync) {
  const entries = run('tar', ['-tzf', file], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024
  })
    .trim()
    .split('\n')
  if (
    !entries.length ||
    entries.some(
      (path) =>
        !path.startsWith('package/') ||
        path.split('/').includes('..') ||
        /[\r\x00]/.test(path)
    )
  )
    throw new Error('Unsafe package archive paths')
  if (entries.filter((path) => path === 'package/package.json').length !== 1)
    throw new Error('Ambiguous package manifest')
  if (
    !entries.some(
      (path) => path.startsWith('package/dist/') && path.endsWith('.js')
    )
  )
    throw new Error('Missing built distribution')
  const metadata = JSON.parse(
    run('tar', ['-xOzf', file, 'package/package.json'], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024
    })
  )
  checkIdentity(metadata.name, metadata.version)
  if (
    metadata.private ||
    lifecycle.some((name) => Object.hasOwn(metadata.scripts ?? {}, name))
  )
    throw new Error('Private package or publish lifecycle hook')
  if (
    Object.keys(metadata.publishConfig ?? {}).some(
      (key) => key !== 'access' && key !== 'registry'
    ) ||
    (metadata.publishConfig?.access !== undefined &&
      metadata.publishConfig.access !== 'public') ||
    (metadata.publishConfig?.registry !== undefined &&
      metadata.publishConfig.registry !== registry)
  )
    throw new Error('Unsafe publishConfig')
  for (const deps of [
    metadata.dependencies,
    metadata.peerDependencies,
    metadata.optionalDependencies,
    metadata.devDependencies
  ]) {
    if (
      Object.values(deps ?? {}).some(
        (value) => typeof value !== 'string' || value.startsWith('workspace:')
      )
    )
      throw new Error('Unresolved workspace dependency')
  }
  return metadata
}

export function verifyRelease(directory, sha, run = execFileSync) {
  if (!shaPattern.test(sha)) throw new Error('Invalid source commit')
  const manifest = jsonFile(join(directory, 'manifest.json'))
  if (
    manifest.sourceSha !== sha ||
    !Array.isArray(manifest.packages) ||
    manifest.packages.length !== packageNames.size
  )
    throw new Error('Artifact source/package inventory mismatch')
  const seen = new Set()
  return manifest.packages.map((item) => {
    checkIdentity(item.name, item.version)
    if (
      seen.has(item.name) ||
      !/^[a-zA-Z0-9_.-]+\.tgz$/.test(item.filename) ||
      !/^[a-f0-9]{64}$/.test(item.sha256)
    )
      throw new Error('Invalid artifact inventory')
    seen.add(item.name)
    const file = resolve(directory, item.filename)
    if (!lstatSync(file).isFile() || digest(readFileSync(file)) !== item.sha256)
      throw new Error('Artifact digest mismatch')
    const metadata = inspectTarball(file, run)
    if (metadata.name !== item.name || metadata.version !== item.version)
      throw new Error('Artifact identity mismatch')
    return { ...item, file, metadata }
  })
}

export function packRelease(root, directory, sha, run = execFileSync) {
  if (!shaPattern.test(sha)) throw new Error('Invalid source commit')
  mkdirSync(directory, { recursive: true })
  if (readdirSync(directory).length)
    throw new Error('Artifact directory must be empty')
  const packages = []
  for (const relative of packagePaths) {
    const folder = join(root, relative)
    const expected = jsonFile(join(folder, 'package.json'))
    checkIdentity(expected.name, expected.version)
    const before = new Set(readdirSync(directory))
    run('pnpm', ['--dir', folder, 'pack', '--pack-destination', directory], {
      stdio: 'inherit',
      env: { ...process.env, npm_config_ignore_scripts: 'true' }
    })
    const added = readdirSync(directory).filter((file) => !before.has(file))
    if (added.length !== 1 || !added[0].endsWith('.tgz'))
      throw new Error('Unexpected pack output')
    const metadata = inspectTarball(join(directory, added[0]), run)
    if (
      metadata.name !== expected.name ||
      metadata.version !== expected.version
    )
      throw new Error('Packed identity mismatch')
    packages.push({
      name: metadata.name,
      version: metadata.version,
      filename: added[0],
      sha256: digest(readFileSync(join(directory, added[0])))
    })
  }
  writeFileSync(
    join(directory, 'manifest.json'),
    JSON.stringify({ sourceSha: sha, packages }, null, 2) + '\n'
  )
  verifyRelease(directory, sha, run)
}

function publicationOrder(items) {
  const byName = new Map(items.map((item) => [item.name, item]))
  const done = new Set(),
    active = new Set(),
    ordered = []
  const visit = (item) => {
    if (done.has(item.name)) return
    if (active.has(item.name)) throw new Error('Cyclic publication dependency')
    active.add(item.name)
    for (const name of Object.keys({
      ...item.metadata.dependencies,
      ...item.metadata.optionalDependencies
    }))
      if (byName.has(name)) visit(byName.get(name))
    active.delete(item.name)
    done.add(item.name)
    ordered.push(item)
  }
  for (const item of items) visit(item)
  return ordered
}

export async function publishRelease(directory, sha, resultFile, options = {}) {
  const items = verifyRelease(directory, sha, options.inspectRun)
  const request = options.fetch ?? fetch
  const run = options.run ?? execFileSync
  const token = options.token ?? process.env.NODE_AUTH_TOKEN
  if (!token?.trim()) throw new Error('Environment npm token missing')
  // Use only the setup-node toolchain, not PATH shims or anything downloaded in the artifact.
  const npm = join(
    dirname(process.execPath),
    process.platform === 'win32' ? 'npm.cmd' : 'npm'
  )
  if (!existsSync(npm) && !options.run)
    throw new Error('Trusted npm executable missing')
  const sandbox = mkdtempSync(join(dirname(resultFile), 'npm-publish-'))
  const config = join(sandbox, 'npmrc')
  writeFileSync(
    config,
    '//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}\n',
    { mode: 0o600 }
  )
  const result = { sourceSha: sha, packages: [] }
  writeFileSync(resultFile, JSON.stringify(result))
  try {
    for (const item of publicationOrder(items)) {
      const response = await request(
        `${registry}${encodeURIComponent(item.name)}/${encodeURIComponent(item.version)}`,
        { redirect: 'error', signal: AbortSignal.timeout(15000) }
      )
      if (response.status === 200) {
        const existing = await response.json()
        if (existing.name !== item.name || existing.version !== item.version)
          throw new Error('Unexpected registry response')
        continue
      }
      if (response.status !== 404)
        throw new Error('Registry lookup failed; refusing publication')
      run(
        npm,
        [
          'publish',
          item.file,
          '--ignore-scripts',
          '--access=public',
          `--registry=${registry}`
        ],
        {
          cwd: sandbox,
          stdio: 'inherit',
          env: {
            ...process.env,
            NODE_AUTH_TOKEN: token,
            npm_config_ignore_scripts: 'true',
            npm_config_userconfig: config,
            npm_config_cache: join(sandbox, 'cache'),
            npm_config_globalconfig: join(sandbox, 'empty-global-npmrc')
          }
        }
      )
      result.packages.push({ name: item.name, version: item.version })
      writeFileSync(resultFile, JSON.stringify(result, null, 2) + '\n')
    }
    return result
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
}

export async function createReleases(
  file,
  sha,
  repository,
  token,
  request = fetch
) {
  const result = jsonFile(file)
  if (
    !shaPattern.test(sha) ||
    result.sourceSha !== sha ||
    !Array.isArray(result.packages) ||
    !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository) ||
    !token
  )
    throw new Error('Invalid release report/configuration')
  for (const item of result.packages) {
    checkIdentity(item.name, item.version)
    const tag = `${item.name}@${item.version}`
    const headers = {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'x-github-api-version': '2022-11-28'
    }
    const base = `https://api.github.com/repos/${repository}/releases`
    const existing = await request(`${base}/tags/${encodeURIComponent(tag)}`, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(15000)
    })
    if (existing.status === 200) continue
    if (existing.status !== 404) throw new Error('GitHub release lookup failed')
    const ref = await request(
      `https://api.github.com/repos/${repository}/git/ref/tags/${encodeURIComponent(tag)}`,
      {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      }
    )
    if (ref.status === 200) {
      let object = (await ref.json()).object
      if (object?.type === 'tag' && shaPattern.test(object.sha)) {
        const annotated = await request(
          `https://api.github.com/repos/${repository}/git/tags/${object.sha}`,
          {
            headers,
            redirect: 'error',
            signal: AbortSignal.timeout(15000)
          }
        )
        if (annotated.status !== 200)
          throw new Error('Unable to verify existing tag')
        object = (await annotated.json()).object
      }
      if (object?.type !== 'commit' || object.sha !== sha)
        throw new Error('Existing tag points to another commit')
    } else if (ref.status !== 404) throw new Error('GitHub tag lookup failed')

    const response = await request(base, {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        tag_name: tag,
        target_commitish: sha,
        name: tag,
        body: `Published ${tag} from ${sha}.`
      })
    })
    if (response.status !== 201)
      throw new Error('GitHub release creation failed')
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [mode, location, sha, output] = process.argv.slice(2)
  if (mode === 'pack') packRelease(process.cwd(), resolve(location), sha)
  else if (mode === 'verify') verifyRelease(resolve(location), sha)
  else if (mode === 'publish')
    await publishRelease(resolve(location), sha, resolve(output))
  else if (mode === 'github-releases')
    await createReleases(
      resolve(location),
      sha,
      process.env.GITHUB_REPOSITORY,
      process.env.GITHUB_TOKEN
    )
  else throw new Error('Expected pack, verify, publish or github-releases mode')
}
