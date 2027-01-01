import { testApiGuard } from '../../shared/test/guard-fixture.ts'
import { testRate } from '../../shared/test/client-fixture.ts'
export async function apiGuard(...args: Parameters<typeof testApiGuard>) {
  const original = globalThis.fetch
  globalThis.fetch = (input, init) =>
    String(input) === testRate.url
      ? Promise.resolve(Response.json({ result: 0 }))
      : original(input, init)
  try {
    return await testApiGuard(...args)
  } finally {
    globalThis.fetch = original
  }
}
