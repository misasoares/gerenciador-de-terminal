import { defineConfig } from 'vitest/config'

export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify('test'), __APP_VERSION__: JSON.stringify('0.0.0-teste') },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 20_000, pool: 'forks' },
})
