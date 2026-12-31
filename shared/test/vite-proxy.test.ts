/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { transpileModule, ModuleKind } from 'typescript'

function config(target?: string) {
  const code = transpileModule(
    readFileSync(
      resolve(__dirname, '../../packages/playground/vite.config.ts'),
      'utf8'
    ),
    { compilerOptions: { module: ModuleKind.CommonJS, esModuleInterop: true } }
  ).outputText
  const exports: any = {}
  new Function('require', 'exports', '__dirname', code)(
    (name: string) => {
      if (name === 'vite')
        return {
          defineConfig: (value: unknown) => value,
          loadEnv: () => ({ VITE_API_PROXY_TARGET: target })
        }
      if (name === '@vitejs/plugin-react') return () => ({})
      return require(name)
    },
    exports,
    resolve(__dirname, '../../packages/playground')
  )
  return exports.default({ mode: 'development' })
}

it('defaults to local backend and discloses the actual configured remote target', () => {
  const previous = process.env.VITE_API_PROXY_TARGET
  delete process.env.VITE_API_PROXY_TARGET
  try {
    expect(config().server.proxy['/api'].target).toBe('http://127.0.0.1:8888')
    const remote = config('https://backend.test')
    expect(remote.server.proxy['/api'].target).toBe('https://backend.test')
    expect(remote.define['import.meta.env.VITE_API_PROXY_ORIGIN']).toBe(
      '"https://backend.test"'
    )
    const info = jest.fn()
    remote.plugins[1].configureServer({ config: { logger: { info } } })
    expect(info.mock.calls[0][0]).toContain('https://backend.test')
    for (const target of [
      'http://remote.test',
      'https://user:secret@remote.test',
      'https://remote.test/path',
      'https://remote.test?token=value'
    ]) {
      expect(() => config(target)).toThrow(/VITE_API_PROXY_TARGET/)
    }
  } finally {
    if (previous === undefined) delete process.env.VITE_API_PROXY_TARGET
    else process.env.VITE_API_PROXY_TARGET = previous
  }
})
