import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
export default defineConfig({
  worker:{format:'es'}, plugins: [vue()], resolve: {alias: {buffer: 'buffer/'}}, clearScreen: false, server: { port: 1420, strictPort: true },
  test: { environment: 'jsdom', include: ['tests/**/*.test.ts'] }
})
