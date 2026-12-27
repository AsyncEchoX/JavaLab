import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'ui',
  plugins: [react()],
  build: {
    outDir: '../dist', emptyOutDir: true, target: 'es2022',
    // Monaco is loaded on demand and only includes the Java language contribution.
    chunkSizeWarningLimit: 3400,
  },
  test: { include: ['test/**/*.test.ts','src/**/*.test.ts'], maxWorkers: 2 }
})
