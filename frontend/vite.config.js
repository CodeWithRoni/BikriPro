import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the same build works on the web, inside Electron (file://)
// and inside Capacitor (Android/iOS WebView).
export default defineConfig(({ mode }) => ({
  // The VPS web app uses clean addresses (/sales/12), so its files must load from the site root
  base: mode === 'vps' ? '/' : './',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:5000',
      '/uploads': 'http://localhost:5000',
    },
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 900 },
}));
