import { defineConfig, type Plugin } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

const apiPort = process.env.ARGUS_API_PORT

/** In `npm run dev:server`, injects the server-mode meta tag into Vite's dev HTML without affecting builds. */
function argusDevServerMeta(): Plugin {
  return {
    name: 'argus-dev-server-meta',
    apply: 'serve',
    transformIndexHtml(html) {
      if (!apiPort) return html
      return html.replace('</head>', '  <meta name="argus-server" content="1" />\n  </head>')
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), viteSingleFile(), argusDevServerMeta()],
  server: {
    host: '127.0.0.1',
    port: 1955,
    ...(apiPort
      ? {
          proxy: {
            '/api': {
              target: `http://127.0.0.1:${apiPort}`,
              changeOrigin: false,
            },
          },
        }
      : {}),
  },
  build: {
    outDir: 'dist-client',
    target: 'es2020',
    chunkSizeWarningLimit: 10000,
    rollupOptions: {
      // "use no memo" is a React Compiler opt-out marker in @xyflow/react's runtime; dropping it is harmless.
      onLog(level, log, handler) {
        if (log.code === 'MODULE_LEVEL_DIRECTIVE' && log.id?.includes('react-compiler-runtime')) return
        handler(level, log)
      },
    },
  },
  test: {
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['**/*.test.ts', 'src/**/*.d.ts'],
    },
  },
})
