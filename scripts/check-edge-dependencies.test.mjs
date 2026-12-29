import assert from 'node:assert/strict'
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { verifyEdgeDependencies } from './check-edge-dependencies.mjs'

const source = fileURLToPath(new URL('../', import.meta.url))
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'tisqleditor-edge-integrity-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const path of [
    'netlify',
    'shared',
    'packages/playground-nextjs/package.json',
    'pnpm-lock.yaml',
    'netlify.toml',
    'scripts/check-edge-dependencies.mjs'
  ]) {
    cpSync(join(source, path), join(root, path), { recursive: true })
  }
  return root
}
const rewrite = (root, path, change) =>
  writeFileSync(
    join(root, path),
    change(readFileSync(join(root, path), 'utf8'))
  )

test('accepts the verified local driver graph', () => verifyEdgeDependencies())
test('rejects changed driver bytes', (t) => {
  const root = fixture(t)
  rewrite(
    root,
    'netlify/vendor/tidbcloud-serverless-0.2.0/index.js',
    (value) => value + '\n// changed\n'
  )
  assert.throws(() => verifyEdgeDependencies(root), /integrity mismatch/)
})
test('rejects switching the import map back to a CDN', (t) => {
  const root = fixture(t)
  rewrite(root, 'netlify/import_map.json', (value) =>
    value.replace(
      './vendor/tidbcloud-serverless-0.2.0/index.js',
      'https://esm.sh/@tidbcloud/serverless'
    )
  )
  assert.throws(() => verifyEdgeDependencies(root))
})
test('rejects version drift in the Next.js declaration or pnpm integrity', (t) => {
  for (const path of [
    'packages/playground-nextjs/package.json',
    'pnpm-lock.yaml'
  ]) {
    const root = fixture(t)
    rewrite(root, path, (value) =>
      path.endsWith('.json')
        ? value.replace('"0.2.0"', '"^0.2.0"')
        : value.replace('sha512-UGmM', 'sha512-corrupt')
    )
    assert.throws(() => verifyEdgeDependencies(root))
  }
})
test('rejects unfrozen Deno configuration and new remote imports', (t) => {
  for (const path of ['netlify/deno.json', 'shared/schema.ts']) {
    const root = fixture(t)
    rewrite(root, path, (value) =>
      path.endsWith('.json')
        ? value.replace('"frozen": true', '"frozen": false')
        : "import 'https://example.com/changed.ts'\n" + value
    )
    assert.throws(() => verifyEdgeDependencies(root))
  }
})
test('Netlify hooks fail the build when the local artifact is modified', async (t) => {
  const root = fixture(t)
  const require = createRequire(import.meta.url)
  const plugin = require(
    join(root, 'netlify/plugins/verify-edge-dependencies/index.js')
  )
  const context = {
    utils: {
      build: {
        failBuild: (message) => {
          throw new Error(message)
        }
      }
    }
  }
  await plugin.onPreBuild(context)
  rewrite(
    root,
    'netlify/vendor/tidbcloud-serverless-0.2.0/index.js',
    (value) => value + '\n// changed\n'
  )
  await assert.rejects(
    plugin.onPreBuild(context),
    /integrity verification failed/
  )
  await assert.rejects(plugin.onBuild(context), /integrity verification failed/)
})
