import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const directories = [
  '',
  'packages/playground/',
  'packages/vue-demo/',
  'packages/playground-nextjs/',
  'packages/extensions/ai-widget/'
]
test('root and package rules ignore runtime env variants while keeping exact templates', () => {
  for (const prefix of directories) {
    for (const name of [
      '.env',
      '.env.local',
      '.env.production',
      '.env.production.local',
      '.env.secrets',
      '.envx.local'
    ]) {
      const path = prefix + name
      assert.equal(
        spawnSync('git', ['check-ignore', '--no-index', '-q', path]).status,
        0,
        `Must ignore ${path}`
      )
    }
    const path = prefix + '.env.example'
    assert.equal(
      spawnSync('git', ['check-ignore', '--no-index', '-q', path]).status,
      1,
      `Must retain ${path}`
    )
  }
})

test('no tracked runtime env file is present', () => {
  const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
  assert.deepEqual(
    paths.filter(
      (path) =>
        /^(?:\.env(?:$|[.])|\.env.*\.local$)/.test(path.split('/').at(-1)) &&
        !path.endsWith('/.env.example') &&
        path !== '.env.example'
    ),
    []
  )
})

test('server templates contain only blank secrets and no credential-bearing URL or retired token', () => {
  for (const path of [
    '.env.example',
    'packages/playground-nextjs/.env.example'
  ]) {
    const text = readFileSync(path, 'utf8')
    for (const line of text
      .split('\n')
      .filter((line) => line.trim() && !line.startsWith('#'))) {
      const [key, ...rest] = line.split('=')
      const value = rest.join('=')
      if (/(?:PASSWORD|TOKEN)$/.test(key))
        assert.equal(value, '', `Secret must be blank in ${path}`)
      assert.doesNotMatch(
        key,
        /^(?:TIDBCLOUD_)?DATABASE_URL$|^(?:TIDBCLOUD_)?API_TOKEN$|^STATEMENT_API_TOKEN$/
      )
    }
  }
})
