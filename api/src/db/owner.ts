// The account that owns the tables (DATABASE_URL). Only start-up uses it: migrations, new tables and the rules on them.
// Everything else runs as the application account in db/client.ts, which owns nothing and cannot change a table or a rule.
import pg from 'pg';
import { env } from '../env.js';

/** Closes its connections by itself when there is nothing left to do. */
export const ownerPool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2, idleTimeoutMillis: 1_000, allowExitOnIdle: true });
