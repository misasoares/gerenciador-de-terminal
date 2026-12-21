import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim()
  } catch {
    return 'sem-git'
  }
})()
const APP_VERSION = (JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version: string }).version
const BUILD_ID = `${commit}-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)}`

export default defineConfig({
  main: {
    define: { __BUILD_ID__: JSON.stringify(BUILD_ID), __APP_VERSION__: JSON.stringify(APP_VERSION) },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          daemon: resolve(__dirname, 'src/daemon/main.ts'),
          'gt-mcp': resolve(__dirname, 'src/mcp/server.ts'),
          'gt-mic': resolve(__dirname, 'src/mic/main.ts'),
        },
      },
    },
  },
  preload: {},
  renderer: { plugins: [react()] },
})
