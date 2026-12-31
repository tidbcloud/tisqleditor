/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { transpileModule, ModuleKind } from 'typescript'
import { Parser } from 'node-sql-parser'
import { apiGuard } from '../../../shared/api-security'

jest.mock('@tidbcloud/serverless', () => ({ connect: jest.fn() }))
const { connect } = require('@tidbcloud/serverless')
const root = resolve(__dirname, '../../..')
const token = 'private-test-token'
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
  jest.clearAllMocks()
  process.env.API_TOKEN = token
  delete process.env.STATEMENT_API_TOKEN
  Object.assign(globalThis, {
    Netlify: {
      env: {
        get: (name: string) => process.env[name.replace(/^TIDBCLOUD_/, '')]
      }
    }
  })
})

for (const [platform, names] of [
  ['next', nextRoutes],
  ['edge', edgeRoutes]
] as const) {
  describe(platform, () => {
    it.each(names)('%s permits valid authenticated requests', async (name) => {
      process.env.DATABASE_URL = 'mysql://test:password@localhost/'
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
        delete process.env.API_TOKEN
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
  expect(await apiGuard(request, token, 'GET')).toBeUndefined()
  expect((await apiGuard(request, '  '))?.status).toBe(401)
})

it('central Next middleware protects future /api routes', async () => {
  const { middleware, config } = require('../middleware')
  expect(config.matcher).toBe('/api/:path*')
  expect(
    (await middleware(new Request('https://localhost/api/future'))).status
  ).toBe(401)
  expect(
    (
      await middleware(
        new Request('https://localhost/api/future', {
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
    (await handler(new Request('https://localhost/api/future'), context)).status
  ).toBe(401)
  expect(context.next).not.toHaveBeenCalled()
  expect(
    (
      await handler(
        new Request('https://localhost/api/future', {
          headers: { authorization: `Bearer ${token}` }
        }),
        context
      )
    ).status
  ).toBe(200)
  expect(context.next).toHaveBeenCalledTimes(1)
  expect(
    (
      await handler(new Request('http://example.test/api/future'), context)
    ).headers.get('strict-transport-security')
  ).toBe('max-age=31536000; includeSubDomains')
})

it('rejects HTTP before reading credentials and ignores untrusted forwarded headers', async () => {
  const req = new Request('http://example.test/api/jobs', {
    headers: { authorization: `Bearer ${token}`, 'x-forwarded-proto': 'https' }
  })
  const headers = jest.spyOn(req.headers, 'get')
  expect((await apiGuard(req, token))?.status).toBe(403)
  expect(headers).not.toHaveBeenCalledWith('authorization')
  expect(
    await apiGuard(req, token, undefined, { trustForwardedProto: true })
  ).toBeUndefined()
  for (const value of ['http', 'https,http', 'HTTPS', '']) {
    req.headers.set('x-forwarded-proto', value)
    expect(
      (await apiGuard(req, token, undefined, { trustForwardedProto: true }))
        ?.status
    ).toBe(403)
  }
  expect(
    (await apiGuard(req, token, undefined, { allowLocalHttp: true }))?.status
  ).toBe(403)
  const local = new Request('http://127.0.0.1/api/jobs', {
    headers: { authorization: `Bearer ${token}` }
  })
  expect((await apiGuard(local, token))?.status).toBe(403)
  expect(
    await apiGuard(local, token, undefined, { allowLocalHttp: true })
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
