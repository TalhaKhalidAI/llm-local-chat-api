import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react-swc'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

const sharedProxy = {
  '/app': {
    target: 'http://127.0.0.1:8000',
    changeOrigin: true,
    ws: true,
  },
  '/health': {
    target: 'http://127.0.0.1:8000',
    changeOrigin: true,
  },
  '/reset-kill-switch': {
    target: 'http://127.0.0.1:8000',
    changeOrigin: true,
  },
}

const allowedHosts = ['maestrai.lab.mli', '192.168.100.185', 'localhost', '127.0.0.1']

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 4000,
    strictPort: true,
    allowedHosts,
    proxy: sharedProxy,
  },
  preview: {
    host: '0.0.0.0',
    port: 4000,
    strictPort: true,
    allowedHosts,
    proxy: sharedProxy,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-utils': ['axios', 'zod', 'zustand', 'react-hook-form'],
        },
      },
    },
    chunkSizeWarningLimit: 1000,
  },
})
