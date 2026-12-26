import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'

// Unique ID for every build: short git commit + build time. Baked into the
// bundle as __APP_BUILD_ID__ and published as /version.json, so an open tab can
// tell when a newer version has been deployed (see src/components/UpdateBanner.tsx).
const gitSha = (() => {
  try { return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return 'nogit' }
})()
const builtAt = new Date().toISOString()
const buildId = `${gitSha}-${builtAt.replace(/\D/g, '').slice(0, 14)}`

const versionFile = (): Plugin => ({
  name: 'version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ buildId, builtAt }) + '\n' })
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), versionFile()],
  base: '/',
  define: {
    __APP_BUILD_ID__: JSON.stringify(buildId),
  },
})
