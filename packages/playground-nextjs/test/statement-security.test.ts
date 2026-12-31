/** @jest-environment node */
import { statementConfiguration } from '../../../shared/statement-security'

it('requires an allowlist for a URL without a database', () => {
  const url = 'mysql://name:password@localhost/'
  expect(() => statementConfiguration(url, undefined)).toThrow()
  expect(statementConfiguration(url, 'game, demo').databases).toEqual([
    'game',
    'demo'
  ])
  expect(statementConfiguration(`${url}game`, undefined).databases).toEqual([
    'game'
  ])
  for (const list of ['', 'game,', 'mysql', 'game?host=attacker']) {
    expect(() => statementConfiguration(url, list)).toThrow()
  }
})
