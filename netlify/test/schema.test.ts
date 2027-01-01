import {
  clientConfiguration,
  credential,
  testRate
} from '../../shared/test/client-fixture.ts'
import schema from '../edge-functions/schema.ts'

const assert = (condition: unknown, message = 'Assertion failed') => {
  if (!condition) throw new Error(message)
}

async function run(
  request: Request,
  env: Record<string, string>,
  fetcher: typeof fetch
) {
  const previousFetch = globalThis.fetch
  const globals = globalThis as typeof globalThis & { Netlify?: unknown }
  const previousNetlify = globals.Netlify
  globalThis.fetch = (input, init) =>
    String(input) === testRate.url
      ? Promise.resolve(Response.json({ result: 0 }))
      : fetcher(input, init)
  globals.Netlify = { env: { get: (name: string) => env[name] } }
  try {
    return await schema(request)
  } finally {
    globalThis.fetch = previousFetch
    globals.Netlify = previousNetlify
  }
}

const environment = {
  API_AUTH_REDIS_REST_URL: testRate.url,
  API_AUTH_REDIS_REST_TOKEN: testRate.token,
  TIDBCLOUD_API_CLIENTS: clientConfiguration('test-api-token'),
  TIDBCLOUD_DATABASE_HOST: 'gateway.example.com',
  TIDBCLOUD_DATABASE_USER: 'test-user',
  TIDBCLOUD_DATABASE_PASSWORD: 'test-password',
  TIDBCLOUD_STATEMENT_ALLOWED_DATABASES: 'game'
}
const authenticated = () =>
  new Request('https://playground.example/api/schema', {
    headers: { authorization: `Bearer ${credential('test-api-token')}` }
  })

Deno.test(
  'the real vendored driver reads only allowlisted schema without module/network permissions',
  async () => {
    const queries: string[] = []
    const response = await run(
      authenticated(),
      environment,
      async (input, init) => {
        assert(String(input) === 'https://http-gateway.example.com/v1beta/sql')
        assert(!String(input).includes('test-password'))
        const headers = new Headers(init?.headers)
        assert(headers.get('TiDB-Database') === 'game')
        assert(
          headers.get('Authorization') ===
            'Basic ' + btoa('test-user:test-password')
        )
        assert(headers.get('User-Agent') === 'serverless-js/0.2.0')
        const query = JSON.parse(String(init?.body)).query
        queries.push(query)
        const tables = queries.length === 1
        return Response.json(
          {
            types: (tables
              ? ['name']
              : ['col', 'data_type', 'is_nullable']
            ).map((name) => ({ name, type: 'VARCHAR' })),
            rows: tables ? [['games']] : [['id', 'int', 'NO']]
          },
          { headers: { 'TiDB-Session': 'fake-session' } }
        )
      }
    )
    assert(response.status === 200)
    assert(response.headers.get('cache-control') === 'no-store')
    const payload = await response.json()
    assert(
      JSON.stringify(payload.data) ===
        JSON.stringify([
          {
            name: 'game',
            tables: [
              {
                name: 'games',
                columns: [{ col: 'id', data_type: 'int', nullable: false }]
              }
            ]
          }
        ])
    )
    assert(queries.length === 2)
    assert(
      queries.every(
        (query) =>
          query.includes("table_schema = 'game'") &&
          !query.includes('SHOW DATABASES')
      )
    )
  }
)

Deno.test(
  'authorization and invalid configuration reject before the driver sends credentials',
  async () => {
    let calls = 0
    const unexpected: typeof fetch = async () => {
      calls++
      throw new Error('Unexpected network call')
    }
    const denied = await run(
      new Request('https://playground.example/api/schema'),
      environment,
      unexpected
    )
    assert(denied.status === 401)
    const invalid = await run(
      authenticated(),
      { ...environment, TIDBCLOUD_DATABASE_HOST: '' },
      unexpected
    )
    assert(invalid.status === 503)
    assert(calls === 0)
  }
)

Deno.test(
  'driver failures cannot expose database credentials in the response',
  async () => {
    const response = await run(authenticated(), environment, async () => {
      throw new Error(
        'test-password mysql://test-user:test-password@gateway.example.com/'
      )
    })
    assert(response.status === 502)
    assert(!(await response.text()).includes('test-password'))
  }
)
