import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Конфиг electron-vite: три части — main (процесс Electron), preload (мост), renderer (UI на React).
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()]
  }
})
