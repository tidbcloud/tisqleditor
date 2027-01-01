/** @jest-environment node */
import { statementConfiguration } from '../../../shared/statement-security'
const settings = {
  host: 'localhost',
  username: 'reader',
  password: 'synthetic-test-password'
}

it('requires an explicit database allowlist or selected database', () => {
  expect(() => statementConfiguration(settings, undefined)).toThrow()
  expect(statementConfiguration(settings, 'game, demo').databases).toEqual([
    'game',
    'demo'
  ])
  expect(
    statementConfiguration({ ...settings, database: 'game' }, undefined)
      .databases
  ).toEqual(['game'])
  for (const list of ['', 'game,', 'mysql', 'game?host=attacker'])
    expect(() => statementConfiguration(settings, list)).toThrow()
})

it('assembles separately injected credentials with safe URL encoding', () => {
  const password = 'synthetic:@/%?#&= password'
  const { url } = statementConfiguration(
    {
      ...settings,
      username: 'reader@example',
      password,
      port: '4000',
      database: 'game'
    },
    undefined
  )
  expect(decodeURIComponent(url.password)).toBe(password)
  expect(decodeURIComponent(url.username)).toBe('reader@example')
  expect(url.hostname).toBe('localhost')
  expect(url.port).toBe('4000')
  expect(url.pathname).toBe('/game')
  expect(url.search).toBe('')
  expect(url.hash).toBe('')
})

it.each([
  { host: '' },
  { username: '' },
  { password: '' },
  { host: 'mysql://user:password@host/' },
  { host: 'host/path' },
  { host: 'host?token=value' },
  { port: '0' },
  { port: '65536' },
  { port: '4000@attacker' },
  { database: 'mysql' },
  { password: 'line\nbreak' }
])('fails closed without valid separated settings: %j', (change) => {
  expect(() =>
    statementConfiguration({ ...settings, ...change }, 'game')
  ).toThrow()
})
