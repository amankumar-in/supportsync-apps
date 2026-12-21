import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Each checkout keeps its own pre-bundled dependencies. Worktrees share node_modules through a link, and a shared
  // node_modules/.vite cache let two dev servers overwrite each other's chunks, which loaded two copies of React
  // ("Invalid hook call" on Home in development).
  cacheDir: '.vite-cache',
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    port: 5183,
    strictPort: true,
    // In development the API runs on :4310 and is reached through this proxy, so cookies stay same-origin.
    proxy: { '/api': process.env.API_PROXY ?? 'http://127.0.0.1:4310' },
  },
});
