import path from 'path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = new URL(
    process.env.VITE_API_PROXY_TARGET ||
      env.VITE_API_PROXY_TARGET ||
      'http://127.0.0.1:8888'
  )
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
  if (
    target.username ||
    target.password ||
    target.search ||
    target.hash ||
    target.pathname !== '/' ||
    (target.protocol !== 'https:' && !(local && target.protocol === 'http:'))
  ) {
    throw new Error(
      'VITE_API_PROXY_TARGET must be an HTTPS origin (HTTP allowed only on loopback), without credentials, path, query or fragment'
    )
  }
  return {
    plugins: [
      react(),
      {
        name: 'api-target-disclosure',
        configureServer(server) {
          server.config.logger.info(
            `API proxy target: ${target.origin} — editor AI requests send data here.`
          )
        }
      }
    ],
    define: {
      // Derive disclosure from the actual proxy configuration, not a second env value.
      'import.meta.env.VITE_API_PROXY_ORIGIN': JSON.stringify(target.origin)
    },
    resolve: { alias: { '@': path.resolve(__dirname, './src') } },
    server: {
      proxy: { '/api': { target: target.origin, changeOrigin: true } }
    },
    // Preview serves the built app; never inherit a dev-only remote proxy.
    preview: { proxy: {} }
  }
})
