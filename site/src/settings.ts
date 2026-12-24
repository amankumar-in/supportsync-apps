/** The two addresses of the site, set when it is built (.env.example). No address stands anywhere else in the code. */
import { loadEnv } from 'vite';

const env = { ...loadEnv(process.env.NODE_ENV ?? 'production', process.cwd(), ''), ...process.env };
const address = (name: string, local: string) => (env[name] ?? local).replace(/\/+$/, '');

export const SITE_URL = address('SITE_URL', 'http://localhost:4330');
export const APP_URL = address('APP_URL', 'http://localhost:5183');
