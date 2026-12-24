// Two fictional agencies with everything in them, for the tests that look for a way from one to the other. Each has a record of every type and a row in every table,
// and one row of each table has the same known ID (`twin`). So one ID stands for "some record of the other agency", whatever a route or an action asks for.
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const PASS = 'violet-Harbor-lamp-42';
export interface Side { id: string; slug: string; user: string; email: string; cookie: string; member: { user: string; email: string; cookie: string }; twin: string; mark: string; sys: any; known: Record<string, string> }
export interface Pair { app: FastifyInstance; A: Side; B: Side; tables: string[]; signIn: (side: Side) => Promise<void>; routes: Array<[method: string, path: string]> }

export async function twoAgencies(url: string, env: Record<string, string> = {}): Promise<Pair> {
  Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', ...env });
  await import('../../src/objects/index.js'); const db = await import('../../src/db/client.js'); const { ownerPool } = await import('../../src/db/owner.js');
  const routes: Pair['routes'] = []; const list = Fastify({ pluginTimeout: 120_000 }); list.addHook('onRoute', (r) => { for (const m of [r.method].flat()) if (!['HEAD', 'OPTIONS', 'QUERY', 'TRACE'].includes(m) && !(r as { websocket?: boolean }).websocket) routes.push([m, r.url]); });
  await list.register((await import('@fastify/websocket')).default); await list.register((await import('@fastify/multipart')).default);
  await list.register((await import('../../src/routes/index.js')).moduleRoutes); await list.register((await import('../../src/platform/routes.js')).platformRoutes); await list.ready(); await list.close();
  const app = await (await import('../../src/app.js')).buildApp({ logger: false }) as unknown as FastifyInstance; await (await import('../../src/platform/ddl.js')).syncObjectTables(); await app.ready();
  const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js'); const { oneOfEach } = await import('../security/one-of-each.js'); const { createRecord } = await import('../../src/platform/engine.js'); const { inAgency } = await import('../../src/db/scope.js');
  const at = Date.now(); let n = 0;
  const cookieOf = async (email: string) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: 'http://localhost:5173', 'x-forwarded-for': `10.${++n % 250}.7.1` }, payload: { email, password: PASS } }); return r.cookies.map((c) => `${c.name}=${c.value}`).join('; '); };
  const make = async (key: string): Promise<Side> => {
    const slug = `zztest-pair-${key}-${at}`; const mark = `Quillmarsh${key}${at.toString(36)}`; const agency = await createAgency({ name: `ZZTEST ${mark}`, slug, timezone: 'America/Los_Angeles' }); const email = `admin@${slug}.test`;
    // Everything an agency can turn on is on.
    await db.query(`update agency set settings = coalesce(settings, '{}'::jsonb) || $2::jsonb where id = $1`, [agency.id, JSON.stringify({ foster: { on: true }, time: { on: true }, expenses: { on: true }, meds: { on: true } })]);
    const user = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: `ZZTEST ${mark} admin`, email, password: PASS }); const sys = await systemCtx(agency.id);
    // Everything the agency's roles can hold, so that no answer stops at a missing right.
    const { allPermissionKeys } = await import('../../src/platform/permissions.js'); await db.query(`update role set permissions = $2, record_access = 'all' where id = $1`, [agency.roles.agency_admin, allPermissionKeys()]);
    const person = `person@${slug}.test`; const own = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.trainee!, name: `ZZTEST ${mark} person`, email: person, password: PASS });
    const member = await inAgency(agency.id, () => createRecord(sys, 'member', { first_name: 'ZZTEST', last_name: mark, date_of_birth: '1980-01-01', status: 'active', phone: '8055550147', email: `m@${slug}.test`, owner_id: user }, { system: true })); const known: Record<string, string> = { member: member.id };
    await inAgency(agency.id, () => oneOfEach(sys, known, user, mark));
    return { id: agency.id, slug, user, email, cookie: '', member: { user: own, email: person, cookie: '' }, twin: randomUUID(), mark, sys, known };
  };
  const A = await make('a'); const B = await make('b');
  const tables = (await ownerPool.query(`select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'agency_id' and not a.attisdropped where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition order by 1`)).rows.map((r) => r.name as string);
  await twins(tables, [A, B]);
  // The member website: one person of each agency has an account for the member with the known ID.
  for (const s of [A, B]) { await ownerPool.query(`delete from portal_account where agency_id = $1 and user_id = $2`, [s.id, s.member.user]); await ownerPool.query(`update portal_account set user_id = $2, member_id = $3, kind = 'member', status = 'active' where agency_id = $1 and id = $3`, [s.id, s.member.user, s.twin]); }
  const signIn = async (s: Side) => { s.cookie = await cookieOf(s.email); s.member.cookie = await cookieOf(s.member.email); if (!s.cookie.includes('session') || !s.member.cookie.includes('session')) throw new Error('Sign-in failed'); };
  await signIn(A); await signIn(B); (await import('../../src/platform/engine.js')).invalidateAgencySetup(B.id); return { app, A, B, tables, signIn, routes };
}

/** Copies one row of every table under the known ID, with every link pointing to that ID as well. */
async function twins(tables: string[], sides: Side[]): Promise<void> {
  const { ownerPool } = await import('../../src/db/owner.js'); const client = await ownerPool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    const columns = (await client.query(`select table_name as t, column_name as c, udt_name as k, is_generated as g from information_schema.columns where table_schema = 'public'`)).rows as Array<{ t: string; c: string; k: string; g: string }>;
    const unique = (await client.query(`select c.relname as t, array_agg(a.attname::text) as cols from pg_index i join pg_class c on c.oid = i.indrelid join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey) where i.indisunique and c.relnamespace = 'public'::regnamespace group by c.relname, i.indexrelid`)).rows as Array<{ t: string; cols: string[] }>;
    for (const t of tables) {
      const cols = columns.filter((c) => c.t === t && c.g === 'NEVER'); if (cols.find((c) => c.c === 'id')?.k !== 'uuid') continue; const single = new Set(unique.filter((u) => u.t === t).flatMap((u) => u.cols).filter((c) => c !== 'id' && c !== 'agency_id'));
      for (const s of sides) {
        const value = (c: { c: string; k: string }) => c.c === 'id' ? `'${s.twin}'::uuid` : c.k === 'uuid' && c.c !== 'agency_id' && c.c.endsWith('_id') ? `case when "${c.c}" is null then null else '${s.twin}'::uuid end`
          : single.has(c.c) && ['text', 'varchar'].includes(c.k) && !/user|^key$|^object$|^kind$|^type$|status/.test(c.c) ? `case when "${c.c}" is null then null else left("${c.c}", 180) || '-twin' end` : `"${c.c}"`;
        await client.query(`insert into "${t}" (${cols.map((c) => `"${c.c}"`).join(', ')}) select ${cols.map(value).join(', ')} from "${t}" where agency_id = $1 order by ${cols.some((c) => c.c === 'deleted_at') ? 'deleted_at nulls first, ' : ''}id limit 1`, [s.id]).catch(() => undefined);
      }
    }
  } finally { await client.query(`set session_replication_role = origin`); client.release(); }
}

/** Answers for the inputs a route or an action names in its schema: a known ID wherever an ID is asked for, and something that fits everywhere else. */
export function filled(schema: any, side: Side, key = '', more = true, root = schema, deep = 0): unknown {
  if (!schema || typeof schema !== 'object' || deep > 14) return undefined; /* a schema that holds itself ends here */ const s = schema.$ref ? String(schema.$ref).replace(/^#\/?/, '').split('/').filter(Boolean).reduce((o: any, k: string) => o?.[k], root) : schema; 
  if (s.const !== undefined) return s.const; if (Array.isArray(s.enum)) return /object/.test(key) && s.enum.includes('member') ? 'member' : s.enum.find((v: unknown) => v !== null);
  const some = s.anyOf ?? s.oneOf; if (some) return filled(some.find((x: any) => /uuid/.test(JSON.stringify(x).slice(0, 300))) ?? some.find((x: any) => x.type !== 'null') ?? some[0], side, key, more, root, deep + 1); if (s.allOf) return Object.assign({}, ...s.allOf.map((x: any) => filled(x, side, key, more, root, deep + 1)));
  const type = Array.isArray(s.type) ? s.type.find((t: string) => t !== 'null') : s.type;
  if (type === 'object' || s.properties) return Object.fromEntries(Object.entries(s.properties ?? {}).filter(([k]) => more || (s.required ?? []).includes(k)).map(([k, v]) => [k, filled(v, side, k, more, root, deep + 1)]).filter(([, v]) => v !== undefined));
  if (type === 'array') { const one = filled(s.items ?? {}, side, key.replace(/s$/, ''), more, root, deep + 1); return one === undefined ? [] : Array.from({ length: Math.max(1, Math.min(s.minItems ?? 1, 3)) }, () => one); }
  if (type === 'integer' || type === 'number') return Math.min(s.maximum ?? 1e9, Math.max(1, s.minimum ?? 1)); if (type === 'boolean') return true;
  if (type !== 'string') return /id$|ids$/i.test(key) ? side.twin : undefined;
  const p = String(s.pattern ?? ''); const today = new Date().toISOString();
  if (s.format === 'uuid' || p.includes('[0-9a-fA-F]{8}')) return side.twin; if (s.format === 'date-time') return today; if (s.format === 'date') return today.slice(0, 10); if (s.format === 'email') return `someone@${side.slug}.test`; if (s.format === 'uri') return 'https://example.test/x'; if (s.format === 'time') return '09:00';
  if (p) { for (const t of [today.slice(0, 10), today.slice(0, 7), today.slice(0, 4), '09:00', '8055550147', '+18055550147', '1234567893', '123456', '1234', 'E11.9', 'T1016', '91234567A', '93101', 'zztest', 'ZZTEST', 'A', '1', '#336699', 'a'.repeat(64)]) try { if (new RegExp(p, 'u').test(t)) return t; } catch { return 'zztest'; } return 'zztest'; }
  if (/^(user|staff|assignee|owner|reviewer|supervisor|author|manager|host|approver|delegate|recipient)(_?ids?)?$|(user|staff|manager|supervisor|assignee|by)_?ids?$/i.test(key)) return side.user; if (/ids?$/i.test(key) || /^(member|episode|program|payer|record|site)$/i.test(key)) return side.twin; if (/^object$|_object$/i.test(key)) return 'member';
  if (/email/i.test(key)) return `someone@${side.slug}.test`; if (/phone/i.test(key)) return '8055550147'; if (/(date|_on|day|from|start|to|end|until)$/i.test(key)) return today.slice(0, 10); if (/month|period/i.test(key)) return today.slice(0, 7); if (/zone/i.test(key)) return 'America/Los_Angeles';
  return 'ZZTEST planted words'.slice(0, s.maxLength ?? 60).padEnd(s.minLength ?? 0, '.');
}
