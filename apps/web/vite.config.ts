import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // Same-origin /api calls in dev: no CORS setup needed in the browser
    proxy: { '/api': { target: apiTarget, changeOrigin: true } },
  },
});
