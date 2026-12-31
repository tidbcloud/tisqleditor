/** @jest-environment node */
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  timingSafeEqual as nativeEqual,
  webcrypto,
  randomUUID
} from 'node:crypto'
import {
  transpileModule,
  ModuleKind,
  ScriptTarget,
  createSourceFile,
  forEachChild,
  isCallExpression,
  isIdentifier,
  isAwaitExpression
} from 'typescript'
import { timingSafeEqualStrings } from '../../../shared/safe-equal'
import { clientConfiguration } from '../../../shared/test/client-fixture'
import { apiGuard } from '../../../shared/api-security'

const root = resolve(__dirname, '../../..')
let cryptoDescriptor: PropertyDescriptor | undefined
beforeEach(() => {
  cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
})
afterEach(() => {
  if (cryptoDescriptor)
    Object.defineProperty(globalThis, 'crypto', cryptoDescriptor)
})

it.each([
  ['Bearer private-secret', 'Bearer private-secret', true],
  ['Bearer private-secret', 'Bearer private-secreT', false],
  ['Bearer private-secret', 'Bearer private-secret-longer', false],
  ['Bearer private-secret', 'Bearer private-secre', false],
  ['', 'Bearer private-secret', false],
  ['Bearer', 'Bearer private-secret', false],
  ['', '', true],
  ['秘密é', '秘密é', true],
  ['é', 'e\u0301', false]
])(
  'compares encoded strings correctly: case %#',
  async (actual, expected, result) => {
    expect(
      await timingSafeEqualStrings(actual as string, expected as string)
    ).toBe(result)
  }
)

it('delegates fixed-size digests to the native extension when one is available', async () => {
  const equal = jest.fn((left: ArrayBuffer, right: ArrayBuffer) => {
    expect(left.byteLength).toBe(32)
    expect(right.byteLength).toBe(32)
    return nativeEqual(new Uint8Array(left), new Uint8Array(right))
  })
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      randomUUID,
      subtle: {
        digest: webcrypto.subtle.digest.bind(webcrypto.subtle),
        timingSafeEqual: equal
      }
    }
  })
  expect(await timingSafeEqualStrings('same', 'same')).toBe(true)
  expect(await timingSafeEqualStrings('same', 'different-length')).toBe(false)
  expect(equal).toHaveBeenCalledTimes(2)
})

it('does not permit authentication if a crypto operation fails', async () => {
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      randomUUID,
      subtle: {
        digest: async () => {
          throw new Error('test crypto failure')
        }
      }
    }
  })
  const request = new Request('https://example.test/api/hello', {
    headers: { authorization: 'Bearer secret' }
  })
  await expect(
    apiGuard(request, clientConfiguration('secret'), 'GET')
  ).rejects.toThrow('test crypto failure')
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      randomUUID,
      subtle: { digest: async () => new ArrayBuffer(0) }
    }
  })
  await expect(
    apiGuard(request, clientConfiguration('secret'), 'GET')
  ).rejects.toThrow('Unexpected SHA-256 output')
})

it('runs guard and comparison in the actual Next.js bundled Edge VM', async () => {
  const { EdgeRuntime } = require('next/dist/compiled/edge-runtime')
  const runtime = new EdgeRuntime()
  const plainScript = (file: string) =>
    transpileModule(readFileSync(resolve(root, file), 'utf8'), {
      compilerOptions: {
        module: ModuleKind.ESNext,
        target: ScriptTarget.ES2020
      }
    })
      .outputText.replace(/^import[^\n]+\n/gm, '')
      .replace(/export (async )?function/g, '$1function')
  runtime.evaluate(
    plainScript('shared/audit.ts') +
      '\n' +
      plainScript('shared/safe-equal.ts') +
      '\n' +
      plainScript('shared/api-security.ts')
  )
  const result = await runtime.evaluate(`(async () => {
    const request = value => new Request('https://example.test/api/hello', { headers: { authorization: value } });
    return {
      digest: typeof crypto.subtle.digest,
      matched: await timingSafeEqualStrings('same', 'same'),
      mismatch: await timingSafeEqualStrings('same', 'same-prefix-other'),
      allowed: (await apiGuard(request('Bearer secret'), ${JSON.stringify(clientConfiguration('secret'))}, 'GET')) === undefined,
      denied: (await apiGuard(request('Bearer wrong'), ${JSON.stringify(clientConfiguration('secret'))}, 'GET')).status,
      unconfigured: (await apiGuard(request('Bearer undefined'), undefined, 'GET')).status
    };
  })()`)
  expect(result).toEqual({
    digest: 'function',
    matched: true,
    mismatch: false,
    allowed: true,
    denied: 401,
    unconfigured: 401
  })
})

it('requires every production apiGuard call to be awaited', () => {
  const files = (directory: string): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? files(resolve(directory, entry.name))
        : [resolve(directory, entry.name)]
    )
  const sources = [
    ...files(resolve(root, 'netlify/edge-functions')),
    ...files(resolve(root, 'packages/playground-nextjs/app/api')),
    resolve(root, 'packages/playground-nextjs/middleware.ts')
  ].filter((file) => file.endsWith('.ts'))
  let calls = 0
  for (const file of sources) {
    const source = createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ScriptTarget.Latest,
      true
    )
    const visit = (node: any) => {
      if (
        isCallExpression(node) &&
        isIdentifier(node.expression) &&
        node.expression.text === 'apiGuard'
      ) {
        calls++
        expect(isAwaitExpression(node.parent)).toBe(true)
      }
      forEachChild(node, visit)
    }
    visit(source)
  }
  expect(calls).toBeGreaterThanOrEqual(11)
})
