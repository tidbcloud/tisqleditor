import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createApiClient } from './create-api-client.mjs'

test('generates independent 32-byte secrets with hashes and bounded expiration', () => {
  const policy = {
    id: 'integration',
    owner: 'team',
    role: 'schema-reader',
    scopes: ['schema:read'],
    databases: ['demo']
  }
  const a = createApiClient(policy)
  const b = createApiClient(policy)
  const secret = a.credential.split('.')[1]
  assert.match(secret, /^[a-f0-9]{64}$/)
  assert.notEqual(a.credential, b.credential)
  assert.equal(
    a.client.tokenHash,
    createHash('sha256').update(secret).digest('hex')
  )
  assert.equal(a.client.revokedAt, null)
  assert.equal(
    Date.parse(a.client.expiresAt) - Date.parse(a.client.issuedAt),
    86400000
  )
  assert.equal(JSON.stringify(a.client).includes(secret), false)
  assert.throws(() => createApiClient(policy, 2161))
})
