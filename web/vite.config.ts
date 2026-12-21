import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Each checkout keeps its own pre-bundled dependencies. Worktrees share node_modules through a link, and a shared
  // node_modules/.vite cache let two dev servers overwrite each other's chunks, which loaded two copies of React
  // ("Invalid hook call" on Home in development).
  cacheDir: '.vite-cache',
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    rolldownOptions: {
      output: {
        // The PDF reader's worker ships as .mjs, which a plain static file server sends as a download type, and a
        // browser refuses to run a module script that is not served as JavaScript. Emitting it as .js keeps PDF pages
        // drawing wherever the built site is hosted.
        assetFileNames: (asset) => (asset.names.some((name) => name.endsWith('.mjs')) ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]'),
      },
    },
  },
  server: {
    port: 5183,
    strictPort: true,
    // In development the API runs on :4310 and is reached through this proxy, so cookies stay same-origin.
    // ws: the live room of a video visit is a WebSocket on the same path.
    proxy: { '/api': { target: process.env.API_PROXY ?? 'http://127.0.0.1:4310', ws: true } },
  },
});
