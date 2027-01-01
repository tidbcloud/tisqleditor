/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { transpileModule, ModuleKind } from 'typescript'
import { Parser } from 'node-sql-parser'
import {
  clientConfiguration,
  credential,
  fixtureClient,
  testRate
} from '../../../shared/test/client-fixture'
import { testApiGuard as apiGuard } from '../../../shared/test/guard-fixture'

jest.mock('@tidbcloud/serverless', () => ({ connect: jest.fn() }))
const { connect } = require('@tidbcloud/serverless')
const root = resolve(__dirname, '../../..')
const token = credential('private-test-token')
const nextRoutes = ['schema', 'jobs', 'chat2data', 'refine-sql']
const edgeRoutes = ['schema', 'job-status', 'chat2data', 'refine-sql', 'hello']

function edgeHandler(name: string) {
  const filename = resolve(root, 'netlify/edge-functions', `${name}.ts`)
  const code = transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ModuleKind.CommonJS }
  }).outputText
  const exports: any = {}
  new Function('require', 'exports', code)((specifier: string) => {
    if (specifier.includes('node-sql-parser')) return { Parser }
    if (specifier.includes('@tidbcloud/serverless')) return { connect }
    return require(resolve(root, 'netlify/edge-functions', specifier))
  }, exports)
  return exports.default
}

beforeEach(() => {
  process.env.API_AUTH_REDIS_REST_URL = testRate.url
  process.env.API_AUTH_REDIS_REST_TOKEN = testRate.token
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ result: 0 }))
  jest.clearAllMocks()
  process.env.API_CLIENTS = clientConfiguration(token)
  delete process.env.STATEMENT_API_TOKEN
  Object.assign(globalThis, {
    Netlify: {
      env: {
        get: (name: string) => process.env[name.replace(/^TIDBCLOUD_/, '')]
      }
    }
  })
})

afterEach(() => jest.restoreAllMocks())

for (const [platform, names] of [
  ['next', nextRoutes],
  ['edge', edgeRoutes]
] as const) {
  describe(platform, () => {
    it.each(names)('%s permits valid authenticated requests', async (name) => {
      Object.assign(process.env, {
        DATABASE_HOST: 'localhost',
        DATABASE_USER: 'test',
        DATABASE_PASSWORD: 'synthetic-test-password'
      })
      process.env.STATEMENT_ALLOWED_DATABASES = 'game'
      connect.mockReturnValue({ execute: jest.fn().mockResolvedValue([]) })
      const method = ['schema', 'jobs', 'job-status', 'hello'].includes(name)
        ? 'GET'
        : 'POST'
      const handler =
        platform === 'edge'
          ? edgeHandler(name)
          : require(`../app/api/${name}/route`)[method]
      const res = await handler(
        new Request(`https://localhost/api/${name}?job_id=mock-chat2data`, {
          method,
          headers: { authorization: `Bearer ${token}` },
          ...(method === 'POST'
            ? {
                body: JSON.stringify({
                  database: 'game',
                  sql: 'SELECT 1',
                  question: 'demo'
                })
              }
            : {})
        }),
        {}
      )
      expect(res.status).toBe(200)
      if (!['schema'].includes(name)) expect(connect).not.toHaveBeenCalled()
    })

    it.each(names)(
      '%s rejects missing/wrong/absent-config credentials before side effects',
      async (name) => {
        const method = ['schema', 'jobs', 'job-status', 'hello'].includes(name)
          ? 'GET'
          : 'POST'
        const handler =
          platform === 'edge'
            ? edgeHandler(name)
            : require(`../app/api/${name}/route`)[method]
        for (const auth of [
          undefined,
          'Bearer wrong',
          'Basic private-test-token'
        ]) {
          const req = new Request(`https://localhost/api/${name}`, {
            method,
            headers: auth ? { authorization: auth } : {}
          })
          const json = jest.spyOn(req, 'json')
          const res = await handler(req, {})
          expect(res.status).toBe(401)
          expect(res.headers.get('cache-control')).toBe('no-store')
          expect(json).not.toHaveBeenCalled()
        }
        delete process.env.API_CLIENTS
        expect(
          (
            await handler(
              new Request(`https://localhost/api/${name}`, {
                method,
                headers: { authorization: `Bearer ${token}` }
              }),
              {}
            )
          ).status
        ).toBe(401)
        expect(connect).not.toHaveBeenCalled()
      }
    )
    it.each(names)(
      '%s rejects unsupported methods when directly invoked',
      async (name) => {
        const method = ['schema', 'jobs', 'job-status', 'hello'].includes(name)
          ? 'GET'
          : 'POST'
        const handler =
          platform === 'edge'
            ? edgeHandler(name)
            : require(`../app/api/${name}/route`)[method]
        const res = await handler(
          new Request(`https://localhost/api/${name}`, {
            method: 'DELETE',
            headers: { authorization: `Bearer ${token}` }
          }),
          {}
        )
        expect(res.status).toBe(405)
        expect(res.headers.get('allow')).toBe(method)
        expect(connect).not.toHaveBeenCalled()
      }
    )
  })
}

it('permits valid credentials and rejects whitespace-only configuration', async () => {
  const request = new Request('https://localhost/api/jobs', {
    headers: { authorization: `Bearer ${token}` }
  })
  expect(
    await apiGuard(request, clientConfiguration(token), 'GET')
  ).toBeUndefined()
  expect((await apiGuard(request, '  '))?.status).toBe(401)
})

it('central Next middleware enforces endpoint permissions', async () => {
  const { middleware, config } = require('../middleware')
  expect(config.matcher).toBe('/api/:path*')
  expect(
    (await middleware(new Request('https://localhost/api/schema'))).status
  ).toBe(401)
  expect(
    (
      await middleware(
        new Request('https://localhost/api/schema', {
          headers: { authorization: `Bearer ${token}` }
        })
      )
    ).headers.get('x-middleware-next')
  ).toBe('1')
})

it('Netlify middleware blocks dispatch or continues only with valid credentials', async () => {
  const handler = edgeHandler('api-auth')
  const context = { next: jest.fn(async () => new Response('ok')) }
  expect(
    (await handler(new Request('https://localhost/api/schema'), context)).status
  ).toBe(401)
  expect(context.next).not.toHaveBeenCalled()
  expect(
    (
      await handler(
        new Request('https://localhost/api/schema', {
          headers: { authorization: `Bearer ${token}` }
        }),
        context
      )
    ).status
  ).toBe(200)
  expect(context.next).toHaveBeenCalledTimes(1)
  expect(
    (
      await handler(new Request('http://example.test/api/schema'), context)
    ).headers.get('strict-transport-security')
  ).toBe('max-age=31536000; includeSubDomains')
})

it('rejects HTTP before reading credentials and ignores untrusted forwarded headers', async () => {
  const req = new Request('http://example.test/api/jobs', {
    headers: { authorization: `Bearer ${token}`, 'x-forwarded-proto': 'https' }
  })
  const headers = jest.spyOn(req.headers, 'get')
  expect((await apiGuard(req, clientConfiguration(token)))?.status).toBe(403)
  expect(headers).not.toHaveBeenCalledWith('authorization')
  expect(
    await apiGuard(req, clientConfiguration(token), undefined, {
      trustForwardedProto: true
    })
  ).toBeUndefined()
  for (const value of ['http', 'https,http', 'HTTPS', '']) {
    req.headers.set('x-forwarded-proto', value)
    expect(
      (
        await apiGuard(req, clientConfiguration(token), undefined, {
          trustForwardedProto: true
        })
      )?.status
    ).toBe(403)
  }
  expect(
    (
      await apiGuard(req, clientConfiguration(token), undefined, {
        allowLocalHttp: true
      })
    )?.status
  ).toBe(403)
  const local = new Request('http://127.0.0.1/api/jobs', {
    headers: { authorization: `Bearer ${token}` }
  })
  expect((await apiGuard(local, clientConfiguration(token)))?.status).toBe(403)
  expect(
    await apiGuard(local, clientConfiguration(token), undefined, {
      allowLocalHttp: true
    })
  ).toBeUndefined()
})

it('every direct handler rejects public HTTP before parsing or database access', async () => {
  for (const [platform, names] of [
    ['next', nextRoutes],
    ['edge', edgeRoutes]
  ] as const) {
    for (const name of names) {
      const method = ['schema', 'jobs', 'job-status', 'hello'].includes(name)
        ? 'GET'
        : 'POST'
      const handler =
        platform === 'edge'
          ? edgeHandler(name)
          : require(`../app/api/${name}/route`)[method]
      const req = new Request(`http://example.test/api/${name}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          'x-forwarded-proto': 'https'
        }
      })
      const json = jest.spyOn(req, 'json')
      expect((await handler(req, {})).status).toBe(403)
      expect(json).not.toHaveBeenCalled()
    }
  }
  expect(connect).not.toHaveBeenCalled()
})

it('production cannot enable the local HTTP exception', async () => {
  const previous = process.env.NODE_ENV
  Object.assign(process.env, { NODE_ENV: 'production' })
  process.env.API_ALLOW_LOCAL_HTTP = 'true'
  try {
    const handler = require('../app/api/jobs/route').GET
    expect(
      (
        await handler(
          new Request('http://localhost/api/jobs', {
            headers: { authorization: `Bearer ${token}` }
          })
        )
      ).status
    ).toBe(403)
  } finally {
    Object.assign(process.env, { NODE_ENV: previous })
    delete process.env.API_ALLOW_LOCAL_HTTP
  }
})

for (const platform of ['next', 'edge'] as const) {
  it(`${platform}: scopes, client database restrictions and fixed handler policies are enforced`, async () => {
    const clients = [
      {
        ...fixtureClient('schema-test-token'),
        role: 'schema-reader',
        scopes: ['schema:read'],
        databases: ['game']
      },
      {
        ...fixtureClient('chat-test-token'),
        role: 'ai-user',
        scopes: ['chat:create', 'jobs:read'],
        databases: ['demo']
      },
      {
        ...fixtureClient('other-test-token'),
        role: 'schema-reader',
        scopes: ['schema:read'],
        databases: ['other']
      }
    ]
    process.env.API_CLIENTS = JSON.stringify(clients)
    Object.assign(process.env, {
      DATABASE_HOST: 'localhost',
      DATABASE_USER: 'test',
      DATABASE_PASSWORD: 'synthetic-test-password'
    })
    process.env.STATEMENT_ALLOWED_DATABASES = 'game,demo'
    const execute = jest.fn().mockResolvedValue([])
    connect.mockReturnValue({ execute })
    const handler = (name: string, method: string) =>
      platform === 'edge'
        ? edgeHandler(name === 'jobs' ? 'job-status' : name)
        : require(`../app/api/${name}/route`)[method]
    const request = (
      name: string,
      credentialValue: string,
      database?: string
    ) =>
      new Request(`https://example.test/api/${name}`, {
        method: database === undefined ? 'GET' : 'POST',
        headers: {
          authorization: `Bearer ${credential(credentialValue)}`,
          'x-client-id': 'schema-client',
          'x-role': 'operator'
        },
        ...(database === undefined
          ? {}
          : {
              body: JSON.stringify({
                database,
                question: 'demo',
                sql: 'SELECT 1'
              })
            })
      })
    const schema = handler('schema', 'GET')
    const response = await schema(request('schema', 'schema-test-token'))
    expect(response.status).toBe(200)
    expect(
      (await response.json()).data.map((db: { name: string }) => db.name)
    ).toEqual(['game'])
    expect(execute.mock.calls.every(([, params]) => params[0] === 'game')).toBe(
      true
    )
    execute.mockClear()
    expect((await schema(request('schema', 'other-test-token'))).status).toBe(
      403
    )
    expect((await schema(request('schema', 'chat-test-token'))).status).toBe(
      403
    )
    // Forging the request URL cannot bypass the handler's explicit endpoint policy.
    expect((await schema(request('jobs', 'chat-test-token'))).status).toBe(403)
    expect(execute).not.toHaveBeenCalled()
    const chat = handler('chat2data', 'POST')
    expect(
      (await chat(request('chat2data', 'schema-test-token', 'game'))).status
    ).toBe(403)
    const foreign = request('chat2data', 'chat-test-token', 'game')
    const json = jest.spyOn(foreign, 'json')
    expect((await chat(foreign)).status).toBe(403)
    expect(json).not.toHaveBeenCalled()
    expect(
      (await chat(request('chat2data', 'chat-test-token', 'demo'))).status
    ).toBe(200)
    expect(
      (
        await handler(
          'refine-sql',
          'POST'
        )(request('refine-sql', 'chat-test-token', 'demo'))
      ).status
    ).toBe(403)
    const jobs = handler('jobs', 'GET')
    expect(
      (await jobs(request('jobs?job_id=mock-chat2data', 'chat-test-token')))
        .status
    ).toBe(200)
    expect(
      (await jobs(request('jobs?job_id=mock-refine-sql', 'chat-test-token')))
        .status
    ).toBe(403)
  })
}

it('rejects malformed policy, duplicate client identities/tokens, role escalation and legacy secrets', async () => {
  const [client] = JSON.parse(clientConfiguration(token))
  const request = () =>
    new Request('https://example.test/api/schema', {
      headers: { authorization: `Bearer ${token}` }
    })
  const invalid = [
    undefined,
    '',
    token,
    '[]',
    '{}',
    '{',
    JSON.stringify([client, client]),
    JSON.stringify([client, { ...client, id: 'another' }]),
    JSON.stringify([{ ...client, role: 'admin' }]),
    JSON.stringify([
      { ...client, role: 'schema-reader', scopes: ['chat:create'] }
    ]),
    JSON.stringify([{ ...client, scopes: ['*'] }]),
    JSON.stringify([{ ...client, databases: ['*'] }]),
    JSON.stringify([{ ...client, databases: [] }]),
    JSON.stringify([{ ...client, databases: ['mysql'] }])
  ]
  for (const policy of invalid)
    expect((await apiGuard(request(), policy))?.status).toBe(401)
  process.env.API_TOKEN = token
  process.env.STATEMENT_API_TOKEN = token
  delete process.env.API_CLIENTS
  try {
    expect(
      (await require('../app/api/schema/route').GET(request())).status
    ).toBe(401)
    expect((await edgeHandler('schema')(request())).status).toBe(401)
  } finally {
    delete process.env.API_TOKEN
    delete process.env.STATEMENT_API_TOKEN
  }
})

it('unknown endpoints deny even a fully scoped operator', async () => {
  const request = new Request('https://example.test/api/future', {
    headers: { authorization: `Bearer ${token}` }
  })
  expect((await require('../middleware').middleware(request)).status).toBe(403)
  expect(
    (
      await edgeHandler('api-auth')(request, {
        next: () => {
          throw new Error('must not dispatch')
        }
      })
    ).status
  ).toBe(403)
})

it('rejects retired credential-bearing URL settings without a fallback', async () => {
  const previous = process.env.DATABASE_HOST
  delete process.env.DATABASE_HOST
  process.env.DATABASE_URL =
    'mysql://legacy:synthetic-legacy-password@localhost/game'
  try {
    const request = () =>
      new Request('https://example.test/api/schema', {
        headers: { authorization: `Bearer ${token}` }
      })
    expect(
      (await require('../app/api/schema/route').GET(request())).status
    ).toBe(503)
    expect((await edgeHandler('schema')(request())).status).toBe(503)
    expect(connect).not.toHaveBeenCalled()
  } finally {
    if (previous === undefined) delete process.env.DATABASE_HOST
    else process.env.DATABASE_HOST = previous
    delete process.env.DATABASE_URL
  }
})
