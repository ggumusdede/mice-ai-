import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev: the API (apps/api, Fastify) runs on :3001 under /api (API_PROXY_TARGET overrides, e.g. a second local stack).
const API = process.env.API_PROXY_TARGET ?? 'http://localhost:3001';
// M-1 store app: `vite build --mode native` (or VITE_PLATFORM=native) → dist-native/, the webDir of apps/mobile (Capacitor).
// Same source; the native build sets VITE_PLATFORM=native and needs VITE_API_BASE_URL=https://<domain>/api (docs/13).
export default defineConfig(({ mode }) => {
  const native = mode === 'native' || process.env.VITE_PLATFORM === 'native';
  if (native && !process.env.VITE_API_BASE_URL && process.env.CI !== 'true') {
    console.warn('[vite] native build without VITE_API_BASE_URL: the app will call /api on capacitor://localhost (only useful with live reload)');
  }
  return {
    plugins: [react()],
    define: native ? { 'import.meta.env.VITE_PLATFORM': JSON.stringify('native') } : {},
    server: {
      port: 5173,
      proxy: {
        '/api': { target: API, changeOrigin: true },
      },
    },
    preview: {
      // Codespaces / review hosts (VITE_ALLOWED_HOSTS=".app.github.dev,…"); unset = Vite's default (localhost only)
      ...(process.env.VITE_ALLOWED_HOSTS ? { allowedHosts: process.env.VITE_ALLOWED_HOSTS.split(',').map((h) => h.trim()).filter(Boolean) } : {}),
      proxy: {
        '/api': { target: API, changeOrigin: true },
      },
    },
    build: {
      target: 'es2020',
      sourcemap: !native, // no source maps inside the store binary
      outDir: native ? 'dist-native' : 'dist',
    },
  };
});
