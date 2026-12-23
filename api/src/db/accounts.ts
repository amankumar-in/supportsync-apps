// The names and the sign-in of the two database accounts the application works with. Their password is worked out from the server's own
// secret, so no one has to keep another one. A host that does not let the owner make accounts gives DATABASE_APP_URL instead.
import { createHash, createHmac } from 'node:crypto';
import { env } from '../env.js';

const owner = new URL(env.DATABASE_URL);
const database = decodeURIComponent(owner.pathname.replace(/^\//, '')) || 'postgres';
// Accounts belong to the whole database server, so the name carries the database. PostgreSQL cuts names at 63 characters.
const base = database.toLowerCase().replace(/\W/g, '_');
const short = base.length > 50 || base !== database ? `${base.slice(0, 40)}_${createHash('sha256').update(database).digest('hex').slice(0, 8)}` : base;

export const appUrlGiven = Boolean(env.DATABASE_APP_URL);
/** Signs in for the application. Sees the rows of the one agency that is set, and none without one. */
export const APP_ROLE = env.DATABASE_APP_URL ? decodeURIComponent(new URL(env.DATABASE_APP_URL).username) : `${short}_app`;
/** Cannot sign in. The application account takes it on for a named way over all agencies (db/scope.ts). */
export const SYSTEM_ROLE = `${APP_ROLE.slice(0, 55)}_system`;
export const appPassword = createHmac('sha256', env.BETTER_AUTH_SECRET).update(`database account ${APP_ROLE}`).digest('base64url');

export function appUrl(): string {
  if (env.DATABASE_APP_URL) return env.DATABASE_APP_URL;
  const url = new URL(env.DATABASE_URL); url.username = encodeURIComponent(APP_ROLE); url.password = appPassword; return url.toString();
}
