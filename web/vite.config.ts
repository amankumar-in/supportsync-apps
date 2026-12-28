import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { designValuesPlugin } from './design-values.vite';
import { ownWords } from './own-words.vite';

// The release shown to support and sent with error reports: the commit when the host gives one, else the build time.
const release = (process.env.SOURCE_COMMIT ?? process.env.COOLIFY_COMMIT ?? '').slice(0, 9) || new Date().toISOString().slice(0, 16);

/**
 * One icon family. The Ant Design icon names used by our screens, and the icons inside Ant Design's own controls (arrows,
 * close buttons, result marks), resolve to src/ui/icons.tsx, which draws them with Phosphor.
 */
const bridge = fileURLToPath(new URL('./src/ui/icons.tsx', import.meta.url));
const oneIconFamily = (): Plugin => ({
  name: 'one-icon-family',
  enforce: 'pre',
  resolveId(id) {
    if (id === '@ant-design/icons') return bridge;
    const inside = /^@ant-design\/icons\/es\/icons\/(\w+)$/.exec(id);
    return inside ? `\0icon:${inside[1]}` : null;
  },
  load(id) {
    return id.startsWith('\0icon:') ? `export { ${id.slice(6)} as default } from ${JSON.stringify(bridge)};` : null;
  },
});

/** Our icons are drawn bold, regular and filled (src/ui/Icon.tsx). Phosphor brings three more drawings of each, which nobody ever sees: they stay out of the files that people load. */
export const usedWeights = (code: string): string => {
  const [head, ...drawings] = code.split(/(?=\n  \[\n    "(?:bold|duotone|fill|light|regular|thin)",)/); if (drawings.length !== 6) return code;
  const last = drawings[5]!; const end = last.lastIndexOf('\n]);'); drawings[5] = last.slice(0, end);
  return head + drawings.filter((d) => /"(bold|fill|regular)"/.test(d.slice(0, 24))).map((d) => d.replace(/,?$/, ',')).join('') + last.slice(end);
};
const threeWeights = (): Plugin => ({ name: 'three-weights', apply: 'build', transform: (code, id) => (/@phosphor-icons[\\/]react[\\/]dist[\\/]defs[\\/]/.test(id) ? { code: usedWeights(code), map: null } : null) });

/** One form for the whole app: screens that import from 'antd' get src/ui/antd.tsx, which names every form and clears a server's message when its field changes. */
// With forward slashes, as Vite writes every path. With Windows' own the file imported itself, and each page stayed blank.
const library = fileURLToPath(new URL('./src/ui/antd.tsx', import.meta.url)).replaceAll('\\', '/');
export const oneForm = (): Plugin => ({
  name: 'one-form',
  enforce: 'pre',
  resolveId(id, importer) {
    const from = importer?.split('?')[0]?.replace(/\\/g, '/');
    return id === 'antd' && from && from !== library && !from.includes('/node_modules/') ? library : null;
  },
});

/**
 * What a page may load (REPT-120): our own files and our own server, and nothing from anybody else. No analytics, advertising, session replay or tag manager can run here, even when somebody adds one by mistake.
 * It stands in the page itself, because only the build knows the server's address; who may frame a page is in server/site.conf. A new outside address has to be named here, next to the reason.
 */
export const contentPolicy = (server: string): string => {
  const own = server ? new URL(server).origin : ''; const live = own ? own.replace(/^http/, 'ws') : '';
  return Object.entries({
    'default-src': ["'self'"], 'script-src': ["'self'", "'wasm-unsafe-eval'"], 'worker-src': ["'self'", 'blob:'],
    'style-src': ["'self'", "'unsafe-inline'"], 'font-src': ["'self'", 'data:'], 'img-src': ["'self'", own, 'data:', 'blob:'], 'media-src': ["'self'", own, 'blob:'],
    'connect-src': ["'self'", own, live, 'blob:', 'data:'], 'frame-src': ["'self'", own, 'blob:'], 'object-src': ["'none'"], 'form-action': ["'self'", own], 'base-uri': ["'self'"],
  }).map(([name, from]) => `${name} ${from.filter(Boolean).join(' ')}`).join('; ');
};
const pagePolicy = (): Plugin => {
  let server = '';
  return { name: 'page-policy', apply: 'build', configResolved: (c) => { server = String(c.env.VITE_API_URL ?? ''); }, transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: contentPolicy(server) }, injectTo: 'head-prepend' }] };
};

export default defineConfig({
  plugins: [oneIconFamily(), oneForm(), designValuesPlugin(), ownWords(), threeWeights(), pagePolicy(), react()],
  optimizeDeps: { rolldownOptions: { plugins: [oneIconFamily()] } },
  define: { __RELEASE__: JSON.stringify(release) },
  // Each checkout keeps its own pre-bundled dependencies. Worktrees share node_modules through a link, and a shared
  // node_modules/.vite cache let two dev servers overwrite each other's chunks, which loaded two copies of React
  // ("Invalid hook call" on Home in development).
  cacheDir: '.vite-cache',
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    rolldownOptions: {
      output: {
        // What we do not write ourselves changes rarely. In a file of its own it stays in the browser from one release to the next.
        codeSplitting: { groups: [{ name: 'library', test: /node_modules[\\/](react|react-dom|scheduler|react-router|antd|@ant-design|@rc-component|@tanstack|@phosphor-icons|dayjs)[\\/]/ }] },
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
