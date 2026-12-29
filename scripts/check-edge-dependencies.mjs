import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export function verifyEdgeDependencies(root = repositoryRoot) {
  const text = (path) => readFileSync(join(root, path), 'utf8')
  const json = (path) => JSON.parse(text(path))
  const manifest = json('netlify/vendor/serverless.manifest.json')
  assert.equal(manifest.package, '@tidbcloud/serverless')
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.equal(
    manifest.source,
    `https://registry.npmjs.org/@tidbcloud/serverless/-/serverless-${manifest.version}.tgz`
  )
  assert.equal(
    manifest.directory,
    `netlify/vendor/tidbcloud-serverless-${manifest.version}`
  )
  const driver = json(`${manifest.directory}/package.json`)
  assert.equal(driver.name, manifest.package)
  assert.equal(driver.version, manifest.version)
  assert.equal(
    json('packages/playground-nextjs/package.json').dependencies[
      manifest.package
    ],
    manifest.version
  )
  const lock = text('pnpm-lock.yaml')
  const entry = lock.split(
    `  '@tidbcloud/serverless@${manifest.version}':\n`
  )[1]
  assert.ok(entry, 'Driver version missing from pnpm lockfile')
  assert.equal(
    entry.match(/resolution: \{integrity: ([^}]+)\}/)?.[1],
    manifest.integrity
  )
  assert.deepEqual(Object.keys(manifest.files).sort(), [
    'LICENSE',
    'index.d.ts',
    'index.js',
    'package.json'
  ])
  assert.deepEqual(
    readdirSync(join(root, manifest.directory)).sort(),
    Object.keys(manifest.files).sort()
  )
  for (const [path, expected] of Object.entries(manifest.files)) {
    const actual = createHash('sha256')
      .update(readFileSync(join(root, manifest.directory, path)))
      .digest('hex')
    assert.equal(
      actual,
      expected,
      `Vendored driver integrity mismatch: ${path}`
    )
  }
  const map = json('netlify/import_map.json')
  assert.equal(
    map.imports[manifest.package],
    `./vendor/tidbcloud-serverless-${manifest.version}/index.js`
  )
  const schema = text('netlify/edge-functions/schema.ts')
  assert.match(schema, /import \{ connect \} from '@tidbcloud\/serverless'/)
  assert.ok(
    schema.includes(
      `// @deno-types="../vendor/tidbcloud-serverless-${manifest.version}/index.d.ts"`
    )
  )
  // No remote code resolution belongs in this function's local dependency graph.
  for (const path of [
    'netlify/edge-functions/schema.ts',
    'shared/api-security.ts',
    'shared/safe-equal.ts',
    'shared/statement-security.ts',
    'shared/schema.ts',
    `${manifest.directory}/index.js`
  ]) {
    const source = text(path)
    assert.doesNotMatch(
      source,
      /(?:from\s*|import\s*\(?\s*)['"](?:https?:|npm:|jsr:)/,
      `Remote module import: ${path}`
    )
    assert.doesNotMatch(
      source,
      /\bimport\s*\(/,
      `Dynamic module import: ${path}`
    )
  }
  const deno = json('netlify/deno.json')
  assert.equal(deno.importMap, './import_map.json')
  assert.deepEqual(deno.lock, { path: './deno.lock', frozen: true })
  assert.equal(json('netlify/deno.lock').version, '5')
  assert.match(
    text('netlify.toml'),
    /deno_import_map\s*=\s*"\.\/netlify\/import_map\.json"/
  )
  console.log(
    `Verified vendored ${manifest.package}@${manifest.version}; no CDN module resolution`
  )
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  verifyEdgeDependencies()
}
