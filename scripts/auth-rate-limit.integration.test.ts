/** @jest-environment node */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { authRateScript, reserveAuthAttempt } from '../shared/auth-rate-limit'
import { apiGuard } from '../shared/api-security'
import { clientConfiguration, testRate } from '../shared/test/client-fixture'

let server: ChildProcess
let directory: string
let socket: string
const redis = (...args: string[]) =>
  JSON.parse(
    execFileSync('redis-cli', ['-s', socket, '--json', ...args], {
      encoding: 'utf8'
    })
  )
beforeAll(async () => {
  directory = mkdtempSync(
    (process.platform === 'darwin' ? '/private/tmp' : tmpdir()) + '/tisql-auth-'
  )
  socket = directory + '/redis.sock'
  server = spawn(
    'redis-server',
    [
      '--port',
      '0',
      '--unixsocket',
      socket,
      '--unixsocketperm',
      '700',
      '--save',
      '',
      '--appendonly',
      'no'
    ],
    { env: { ...process.env, LC_ALL: 'C', LANG: 'C' } }
  )
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('Test Redis did not start')),
      3000
    )
    server.on('error', reject)
    server.stdout!.on('data', (chunk) => {
      if (String(chunk).toLowerCase().includes('ready to accept connections')) {
        clearTimeout(timeout)
        resolve()
      }
    })
    server.on('exit', (code) => {
      if (code) {
        clearTimeout(timeout)
        reject(new Error('Test Redis exited'))
      }
    })
  })
})
afterAll(() => {
  try {
    if (socket) redis('SHUTDOWN', 'NOSAVE')
  } catch {
    /* shutdown closes the socket */
  }
  server?.kill()
  if (directory) rmSync(directory, { recursive: true, force: true })
})
beforeEach(() => {
  redis('FLUSHDB')
  jest.spyOn(console, 'info').mockImplementation(() => {})
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const command = JSON.parse(String(init?.body)).map(String)
    return Response.json({ result: redis(...command) })
  })
})
afterEach(() => jest.restoreAllMocks())

it('counts failures across isolated instances and backs off atomically using Redis time', async () => {
  for (let index = 0; index < 5; index++)
    expect(
      (await reserveAuthAttempt(testRate, '192.0.2.1', 'guess')).retryAfter
    ).toBe(0)
  let otherInstance: typeof reserveAuthAttempt
  jest.isolateModules(() => {
    otherInstance = require('../shared/auth-rate-limit').reserveAuthAttempt
  })
  expect(
    (await otherInstance!(testRate, '192.0.2.1', 'guess')).retryAfter
  ).toBe(1)
  const keys = redis('KEYS', '*') as string[]
  expect(keys).toHaveLength(2)
  expect(redis('PTTL', keys[0])).toBeGreaterThan(0)
  for (const key of keys) redis('HSET', key, 'until', '0')
  expect(
    (await otherInstance!(testRate, '192.0.2.1', 'guess')).retryAfter
  ).toBe(0)
  expect(
    (await reserveAuthAttempt(testRate, '192.0.2.1', 'guess')).retryAfter
  ).toBe(2)
})

it('IP limits prevent rotating fingerprints from bypassing the failure budget', async () => {
  for (let index = 0; index < 20; index++)
    expect(
      (await reserveAuthAttempt(testRate, '192.0.2.2', `guess-${index}`))
        .retryAfter
    ).toBe(0)
  expect(
    (await reserveAuthAttempt(testRate, '192.0.2.2', 'new-guess')).retryAfter
  ).toBeGreaterThan(0)
  expect(
    (await reserveAuthAttempt(testRate, '192.0.2.3', 'new-guess')).retryAfter
  ).toBe(0)
})

it('successful validation releases only its own reservation; concurrent guesses are bounded', async () => {
  for (let index = 0; index < 30; index++) {
    const reservation = await reserveAuthAttempt(testRate, '192.0.2.4', 'valid')
    expect(reservation.retryAfter).toBe(0)
    await reservation.release()
  }
  const attempts = await Promise.all(
    Array.from({ length: 30 }, () =>
      reserveAuthAttempt(testRate, '192.0.2.5', 'guess')
    )
  )
  expect(attempts.filter((result) => result.retryAfter === 0)).toHaveLength(5)
})

it('the actual API guard shares the hello/jobs oracle budget across endpoint paths', async () => {
  for (let index = 0; index < 6; index++) {
    const request = new Request(
      `https://example.test/api/${index % 2 ? 'hello' : 'jobs'}`,
      { headers: { authorization: 'Bearer wrong' } }
    )
    const response = await apiGuard(
      request,
      clientConfiguration('secret'),
      undefined,
      { rateLimit: testRate }
    )
    expect(response?.status).toBe(index < 5 ? 401 : 429)
  }
})

it('sends hashes only, uses HTTPS and an atomic EVAL command, and validates REST responses', async () => {
  await reserveAuthAttempt(
    testRate,
    '192.0.2.99',
    'Bearer synthetic-private-value'
  )
  const [input, init] = jest.mocked(fetch).mock.calls[0]
  expect(input).toBe(testRate.url)
  expect(init?.redirect).toBe('error')
  const body = String(init?.body)
  expect(JSON.parse(body).slice(0, 3)).toEqual(['EVAL', authRateScript, 2])
  expect(body).not.toContain('192.0.2.99')
  expect(body).not.toContain('synthetic-private-value')
  await expect(
    reserveAuthAttempt({ ...testRate, url: 'http://remote.test' }, null, '')
  ).rejects.toThrow()
  for (const result of [
    { error: 'denied' },
    { result: '0' },
    { result: -1 },
    { result: 301 }
  ]) {
    jest.mocked(fetch).mockResolvedValueOnce(Response.json(result))
    await expect(reserveAuthAttempt(testRate, null, '')).rejects.toThrow()
  }
})
