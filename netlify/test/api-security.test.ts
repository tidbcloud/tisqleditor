import { timingSafeEqualStrings } from '../../shared/safe-equal.ts'
import { apiGuard } from './test-auth.ts'
import {
  clientConfiguration,
  credential,
  fixtureClient
} from '../../shared/test/client-fixture.ts'

const assert = (condition: unknown) => {
  if (!condition) throw new Error('Assertion failed')
}
const request = (value?: string, method = 'GET') =>
  new Request('https://example.test/api/hello', {
    method,
    headers: value === undefined ? {} : { authorization: value }
  })

Deno.test(
  'Deno Web Crypto provides digest and the shared comparison works without Node imports',
  async () => {
    assert(typeof crypto.subtle.digest === 'function')
    for (const [actual, expected, result] of [
      ['same', 'same', true],
      ['', '', true],
      ['same', 'same-but-longer', false],
      ['same', 'sam', false],
      ['same', 'samE', false],
      ['', 'same', false],
      ['秘密', '秘密', true]
    ] as const)
      assert((await timingSafeEqualStrings(actual, expected)) === result)
  }
)

Deno.test(
  'API guard preserves missing/bad/configuration and method rejection semantics',
  async () => {
    for (const value of [
      undefined,
      '',
      'Bearer',
      'Bearer secretX',
      'Bearer secre',
      'bearer secret',
      'Basic secret'
    ]) {
      const response = await apiGuard(
        request(value),
        clientConfiguration('secret'),
        'GET'
      )
      assert(response?.status === 401)
      assert(response?.headers.get('www-authenticate') === 'Bearer')
      assert(response?.headers.get('cache-control') === 'no-store')
    }
    for (const token of [undefined, '', '   '])
      assert(
        (await apiGuard(request('Bearer undefined'), token))?.status === 401
      )
    assert(
      (await apiGuard(
        request(`Bearer ${credential('secret')}`),
        clientConfiguration('secret'),
        'GET'
      )) === undefined
    )
    const method = await apiGuard(
      request(`Bearer ${credential('secret')}`, 'POST'),
      clientConfiguration('secret'),
      'GET'
    )
    assert(method?.status === 405)
    assert(method?.headers.get('allow') === 'GET')
  }
)

Deno.test(
  'client scopes and database grants are enforced in Deno',
  async () => {
    const policy = JSON.stringify([
      {
        id: 'reader',
        ...fixtureClient('test-reader'),
        role: 'schema-reader',
        scopes: ['schema:read'],
        databases: ['game']
      }
    ])
    const req = new Request('https://example.test/api/schema', {
      headers: { authorization: `Bearer ${credential('test-reader')}` }
    })
    assert((await apiGuard(req, policy)) === undefined)
    assert(
      (
        await apiGuard(
          new Request('https://example.test/api/jobs', {
            headers: { authorization: `Bearer ${credential('test-reader')}` }
          }),
          policy
        )
      )?.status === 403
    )
    const aiPolicy = JSON.stringify([
      {
        id: 'ai',
        ...fixtureClient('test-ai'),
        role: 'ai-user',
        scopes: ['chat:create'],
        databases: ['game']
      }
    ])
    for (const [database, status] of [
      ['other', 403],
      ['game', undefined]
    ] as const) {
      const result = await apiGuard(
        new Request('https://example.test/api/chat2data', {
          method: 'POST',
          headers: { authorization: `Bearer ${credential('test-ai')}` },
          body: JSON.stringify({ database, question: 'demo' })
        }),
        aiPolicy
      )
      assert(result?.status === status)
    }
  }
)
