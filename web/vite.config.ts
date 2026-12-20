import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5183,
    strictPort: true,
    // In development the API runs on :3100 and is reached through this proxy, so cookies stay same-origin.
    proxy: { '/api': process.env.API_PROXY ?? 'http://localhost:3100' },
  },
});
