import { timingSafeEqualStrings } from '../../shared/safe-equal.ts'
import { apiGuard } from '../../shared/api-security.ts'
import { statementAuthorized } from '../../shared/statement-security.ts'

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
      const response = await apiGuard(request(value), 'secret', 'GET')
      assert(response?.status === 401)
      assert(response?.headers.get('www-authenticate') === 'Bearer')
      assert(response?.headers.get('cache-control') === 'no-store')
    }
    for (const token of [undefined, '', '   '])
      assert(
        (await apiGuard(request('Bearer undefined'), token))?.status === 401
      )
    assert(
      (await apiGuard(request('Bearer secret'), 'secret', 'GET')) === undefined
    )
    const method = await apiGuard(
      request('Bearer secret', 'POST'),
      'secret',
      'GET'
    )
    assert(method?.status === 405)
    assert(method?.headers.get('allow') === 'GET')
  }
)

Deno.test(
  'the legacy statement helper shares the same awaited credential comparison',
  async () => {
    assert(await statementAuthorized(request('Bearer secret'), 'secret'))
    for (const value of [
      undefined,
      'Bearer wrong',
      'Bearer secret-longer',
      'Bearer secre'
    ]) {
      assert(!(await statementAuthorized(request(value), 'secret')))
    }
    for (const token of [undefined, '', '  '])
      assert(!(await statementAuthorized(request('Bearer undefined'), token)))
  }
)
