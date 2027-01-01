/** @jest-environment node */
import { apiGuard } from '../api-security'
import {
  clientConfiguration,
  credential,
  fixtureClient,
  testRate
} from './client-fixture'

beforeEach(() => {
  jest.spyOn(console, 'info').mockImplementation(() => {})
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ result: 0 }))
})
afterEach(() => jest.restoreAllMocks())
const request = (value = credential('secret')) =>
  new Request('https://example.test/api/hello', {
    headers: { authorization: `Bearer ${value}` }
  })
const guard = (policy = clientConfiguration('secret'), req = request()) =>
  apiGuard(req, policy, 'GET', { rateLimit: testRate })

it('accepts only a matching key ID and exactly 32 bytes of secret material', async () => {
  expect(await guard()).toBeUndefined()
  for (const value of [
    'secret',
    'test-client.short',
    'test-client.' + 'a'.repeat(63),
    'test-client.' + 'g'.repeat(64),
    'unknown.' + credential('secret').split('.')[1]
  ]) {
    expect(
      (await guard(clientConfiguration('secret'), request(value)))?.status
    ).toBe(401)
  }
})

it('enforces expiry, issue time and per-client revocation without a plaintext fallback', async () => {
  const client = fixtureClient('secret')
  for (const modified of [
    { expiresAt: new Date(Date.now() - 1).toISOString() },
    { issuedAt: new Date(Date.now() + 1000).toISOString() },
    { revokedAt: new Date().toISOString() },
    { tokenHash: 'f'.repeat(64) }
  ])
    expect(
      (await guard(JSON.stringify([{ ...client, ...modified }])))?.status
    ).toBe(401)
  for (const invalid of [
    { issuedAt: undefined },
    { expiresAt: undefined },
    { revokedAt: undefined },
    { expiresAt: 'not-a-date' },
    { owner: '' },
    { tokenHash: 'weak' },
    { token: credential('secret') },
    { expiresAt: new Date(Date.now() + 91 * 86400000).toISOString() }
  ]) {
    expect(
      (await guard(JSON.stringify([{ ...client, ...invalid }])))?.status
    ).toBe(401)
  }
})

it('requires a shared limiter and denies access on errors rather than skipping protection', async () => {
  expect(
    (await apiGuard(request(), clientConfiguration('secret')))?.status
  ).toBe(503)
  jest.mocked(fetch).mockRejectedValueOnce(new Error('unavailable'))
  expect((await guard())?.status).toBe(503)
  jest.mocked(fetch).mockResolvedValueOnce(Response.json({ result: 7 }))
  const limited = await guard()
  expect(limited?.status).toBe(429)
  expect(limited?.headers.get('retry-after')).toBe('7')
  expect(limited?.headers.get('cache-control')).toBe('no-store')
  jest.mocked(fetch).mockImplementation(async (_input, init) => {
    const command = JSON.parse(String(init?.body))
    if (command.at(-1) === 'release') throw new Error('store failed')
    return Response.json({ result: 0 })
  })
  expect((await guard())?.status).toBe(503)
})
