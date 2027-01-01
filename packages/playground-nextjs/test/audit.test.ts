/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { transpileModule, ModuleKind } from 'typescript'
import { testApiGuard as apiGuard } from '../../../shared/test/guard-fixture'
import { audit, auditContext, auditError } from '../../../shared/audit'
import {
  clientConfiguration,
  credential,
  fixtureClient,
  testRate
} from '../../../shared/test/client-fixture'

jest.mock('@tidbcloud/serverless', () => ({ connect: jest.fn() }))
const { connect } = require('@tidbcloud/serverless')
const token = credential('synthetic-audit-client-secret')
const requestId = 'b404e962-0daa-4619-a7eb-2d70f0e2fe17'
let output: jest.SpyInstance
const records = () => output.mock.calls.map(([line]) => JSON.parse(line))
const req = (
  method = 'GET',
  authorization: string | undefined = `Bearer ${token}`
) =>
  new Request(`https://example.test/api/schema?secret=${token}`, {
    method,
    headers: {
      'x-request-id': requestId,
      'x-forwarded-for': '192.0.2.10',
      'user-agent': `malicious ${token}`,
      ...(authorization ? { authorization } : {})
    }
  })
function edge(name: string) {
  const file = resolve(
    __dirname,
    '../../../netlify/edge-functions',
    `${name}.ts`
  )
  const exports: any = {}
  const code = transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ModuleKind.CommonJS }
  }).outputText
  new Function('require', 'exports', code)(
    (name: string) =>
      name === '@tidbcloud/serverless'
        ? { connect }
        : require(resolve(file, '..', name)),
    exports
  )
  return exports.default
}
beforeEach(() => {
  process.env.API_AUTH_REDIS_REST_URL = testRate.url
  process.env.API_AUTH_REDIS_REST_TOKEN = testRate.token
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ result: 0 }))
  output = jest.spyOn(console, 'info').mockImplementation(() => {})
  process.env.API_CLIENTS = clientConfiguration(token)
  Object.assign(process.env, {
    DATABASE_HOST: 'localhost',
    DATABASE_USER: 'audit',
    DATABASE_PASSWORD: 'synthetic-db-password'
  })
  process.env.STATEMENT_ALLOWED_DATABASES = 'game'
  delete process.env.API_TRUST_CLIENT_IP_HEADER
  Object.assign(globalThis, {
    Netlify: {
      env: {
        get: (name: string) => process.env[name.replace(/^TIDBCLOUD_/, '')]
      }
    }
  })
  connect.mockReturnValue({ execute: jest.fn().mockResolvedValue([]) })
})
afterEach(() => jest.restoreAllMocks())

it('logs auth/method refusals with correlation and fingerprint but no raw credential or query', async () => {
  const unauthorized = req('GET', 'Bearer wrong-audit-secret')
  const denied = await apiGuard(unauthorized, clientConfiguration(token))
  expect(denied?.status).toBe(401)
  expect(denied?.headers.get('x-request-id')).toBe(requestId)
  expect(
    (
      await apiGuard(req('DELETE'), clientConfiguration(token), 'GET')
    )?.headers.get('allow')
  ).toBe('GET')
  expect(records()[0]).toMatchObject({
    event: 'auth_failed',
    status: 401,
    method: 'GET',
    path: '/api/schema',
    request_id: requestId,
    source_ip: null,
    user_agent: 'other',
    reason: 'credentials_rejected',
    token_fingerprint: createHash('sha256')
      .update('wrong-audit-secret')
      .digest('hex')
      .slice(0, 16)
  })
  expect(records()[1]).toMatchObject({
    event: 'method_not_allowed',
    status: 405,
    client_id: 'test-client'
  })
  expect(records()[0].timestamp).toMatch(/^\d{4}-\d\d-/)
  const text = JSON.stringify(records())
  expect(text).not.toContain('wrong-audit-secret')
  expect(text).not.toContain(token)
  expect(text).not.toContain('?secret=')
})

it('does not trust arbitrary source/ID headers and does not parse credentials over HTTP', async () => {
  const request = new Request('http://example.test/api/schema', {
    headers: {
      authorization: `Bearer ${token}`,
      'x-request-id': token,
      'x-forwarded-for': '192.0.2.10'
    }
  })
  const get = jest.spyOn(request.headers, 'get')
  expect((await apiGuard(request, clientConfiguration(token)))?.status).toBe(
    403
  )
  expect(get).not.toHaveBeenCalledWith('authorization')
  expect(records()[0]).toMatchObject({
    event: 'access_denied',
    reason: 'https_required',
    token_fingerprint: null,
    source_ip: null
  })
  expect(records()[0].request_id).toMatch(/^[\da-f-]{36}$/)
  expect(records()[0].request_id).not.toBe(token)
  const trusted = req()
  auditContext(trusted, { trustForwardedFor: true })
  audit(trusted, 'access', { status: 200 })
  expect(records()[1]).toMatchObject({
    source_ip: '192.0.2.10',
    source_ip_source: 'trusted_proxy'
  })
})

for (const platform of ['next', 'edge'] as const) {
  it(`${platform}: records success/config/driver errors with matching actual response IDs`, async () => {
    const handler =
      platform === 'next'
        ? require('../app/api/schema/route').GET
        : edge('schema')
    const response = await handler(req(), { ip: '192.0.2.20' })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-request-id')).toBe(requestId)
    expect(records().find((r) => r.event === 'privileged_read')).toMatchObject({
      client_id: 'test-client',
      databases: ['game'],
      status: 200,
      request_id: requestId
    })
    expect(records().find((r) => r.event === 'access')).toMatchObject({
      phase: 'handler',
      status: 200
    })
    if (platform === 'edge') expect(records()[0].source_ip).toBe('192.0.2.20')
    output.mockClear()
    process.env.DATABASE_HOST = ''
    expect((await handler(req(), {})).status).toBe(503)
    expect(records()[0]).toMatchObject({
      event: 'config_error',
      status: 503,
      error_message: 'Missing database connection settings',
      request_id: requestId
    })
    output.mockClear()
    Object.assign(process.env, {
      DATABASE_HOST: 'localhost',
      DATABASE_USER: 'audit',
      DATABASE_PASSWORD: 'synthetic-db-password'
    })
    const error = Object.assign(
      new Error(`driver ${token} synthetic-db-password SELECT private_data`),
      { code: 'ECONNREFUSED' }
    )
    error.stack = `Error: ${error.message}\n at ${token} (https://user:synthetic-db-password@db.test:90:42)\n at secret frame`
    connect.mockImplementationOnce(() => {
      throw error
    })
    const failed = await handler(req(), {})
    expect(failed.status).toBe(502)
    expect(records()[0]).toMatchObject({
      event: 'db_error',
      status: 502,
      databases: ['game'],
      request_id: requestId,
      error_code: 'ECONNREFUSED',
      error_stack: ['at [redacted]:90:42', 'at [redacted]']
    })
    for (const secret of [
      token,
      'synthetic-db-password',
      'SELECT private_data',
      'user:'
    ]) {
      expect(JSON.stringify(records())).not.toContain(secret)
      expect(await failed.clone().text()).not.toContain(secret)
    }
  })
}

it('propagates the ID from Next middleware to the schema handler without pretending continuation status is final', async () => {
  const { middleware } = require('../middleware')
  process.env.API_TRUST_CLIENT_IP_HEADER = 'true'
  const response = await middleware(req())
  expect(response.headers.get('x-middleware-request-x-request-id')).toBe(
    requestId
  )
  expect(records()[0]).toMatchObject({
    event: 'access',
    phase: 'forwarded',
    status: null,
    source_ip: '192.0.2.10'
  })
  const forwarded = new Request('https://example.test/api/schema', {
    headers: {
      authorization: `Bearer ${token}`,
      'x-request-id': response.headers.get('x-middleware-request-x-request-id')!
    }
  })
  expect(
    (await require('../app/api/schema/route').GET(forwarded)).headers.get(
      'x-request-id'
    )
  ).toBe(requestId)
  expect(records().every((record) => record.request_id === requestId)).toBe(
    true
  )
  expect(records().find((record) => record.phase === 'handler').status).toBe(
    200
  )
})

it('Netlify forwards ID and captures actual downstream status, including errors', async () => {
  const handler = edge('api-auth')
  const context = {
    ip: '192.0.2.40',
    next: jest.fn(async (request: Request) => {
      expect(request.headers.get('x-request-id')).toBe(requestId)
      return new Response('downstream', { status: 502 })
    })
  }
  expect((await handler(req(), context)).status).toBe(502)
  expect(records()[0]).toMatchObject({
    event: 'access',
    phase: 'gateway',
    status: 502,
    source_ip: '192.0.2.40'
  })
  output.mockClear()
  const denied = await handler(req('GET', 'Bearer invalid'), context)
  expect(denied.status).toBe(401)
  expect(records().map((record) => record.event)).toEqual([
    'auth_failed',
    'access'
  ])
  expect(context.next).toHaveBeenCalledTimes(1)
  output.mockClear()
  await expect(
    handler(req(), {
      next: async () => {
        throw new Error(token)
      }
    })
  ).rejects.toThrow(token)
  expect(records()[0]).toMatchObject({
    event: 'gateway_error',
    status: 500,
    reason: 'downstream_failed'
  })
  expect(JSON.stringify(records())).not.toContain(token)
})

it('redacts arbitrary exceptions and tolerates a failed log sink', async () => {
  expect(auditError('token=' + token)).toEqual({
    error_message: 'Non-Error exception',
    error_stack: []
  })
  output.mockImplementation(() => {
    throw new Error('sink failed')
  })
  expect(
    (await apiGuard(req('GET', 'Bearer invalid'), clientConfiguration(token)))
      ?.status
  ).toBe(401)
})

it('emits parseable credential-free JSON through the actual Next.js Edge VM console', async () => {
  const { EdgeRuntime } = require('next/dist/compiled/edge-runtime')
  const runtime = new EdgeRuntime()
  const { ScriptTarget } = require('typescript')
  const script = transpileModule(
    readFileSync(resolve(__dirname, '../../../shared/audit.ts'), 'utf8'),
    {
      compilerOptions: {
        module: ModuleKind.ESNext,
        target: ScriptTarget.ES2020
      }
    }
  ).outputText.replace(/export (async )?function/g, '$1function')
  runtime.evaluate(
    'globalThis.auditLines = []; console.info = line => auditLines.push(line)'
  )
  runtime.evaluate(script)
  const line = await runtime.evaluate(`(async () => {
    const request = new Request('https://example.test/api/schema', { headers: { 'x-request-id': '${requestId}' } });
    await auditActor(request, 'Bearer synthetic-edge-audit-secret', 'edge-client');
    audit(request, 'privileged_read', { status: 200, databases: ['game'] });
    return auditLines[0];
  })()`)
  expect(JSON.parse(line)).toMatchObject({
    event: 'privileged_read',
    client_id: 'edge-client',
    request_id: requestId,
    databases: ['game'],
    status: 200
  })
  expect(line).not.toContain('synthetic-edge-audit-secret')
})
