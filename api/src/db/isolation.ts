// The database keeps agencies apart by itself: every table with an agency's rows has a rule that shows, changes and accepts only the rows of
// the agency that is set for the transaction. New tables get the rule at start-up without anyone asking (platform/ddl.ts), and the application
// account is let in only after the rule stands, so a table that was forgotten is closed, not open.
// Precedents: PostgreSQL row-level security as AWS and Supabase describe it for shared tables, and Salesforce's organization ID on every row.
import { SHARED } from './shared-tables.js';
import { APP_ROLE, SYSTEM_ROLE, appPassword, appUrlGiven } from './accounts.js';
import { ownerPool } from './owner.js';

const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await ownerPool.query(text, params)).rows as T[];
const id = (name: string) => `"${name.replace(/"/g, '""')}"`;
/** The agency of the transaction, or nothing. Compared with the column directly, so that the index on the agency is used. */
const AGENCY = `(nullif(current_setting('app.agency', true), ''))::uuid`;

interface Table { name: string; key: 'agency_id' | 'id' | null; secured: boolean; rules: string[]; app: boolean }
const tables = () => q<Table>(
  `select c.relname as name, c.relrowsecurity as secured, has_table_privilege($1, c.oid, 'select') as app,
          case when c.relname = 'agency' then 'id' when exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'agency_id' and not a.attisdropped) then 'agency_id' end as key,
          coalesce((select array_agg(p.polname::text || ' ' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') || ' ' || p.polcmd::text || p.polpermissive::text order by p.polname) from pg_policy p where p.polrelid = c.oid), '{}') as rules
     from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1`, [APP_ROLE]);

async function accounts(): Promise<void> {
  const have = new Set((await q<{ rolname: string }>(`select rolname from pg_roles where rolname = any($1)`, [[APP_ROLE, SYSTEM_ROLE]])).map((r) => r.rolname));
  if (!have.has(SYSTEM_ROLE)) await q(`create role ${id(SYSTEM_ROLE)} nologin nosuperuser nobypassrls nocreatedb nocreaterole`);
  // Its password is made of letters, digits, "-" and "_" only.
  if (!appUrlGiven) await q(`${have.has(APP_ROLE) ? 'alter' : 'create'} role ${id(APP_ROLE)} login noinherit nosuperuser nobypassrls nocreatedb nocreaterole password '${appPassword}'`);
  else if (!have.has(APP_ROLE)) throw new Error('The account in DATABASE_APP_URL does not exist on the database server');
  // Not inherited: the application account has the wider access only while it has taken it on.
  const [is] = await q<{ member: boolean }>(`select pg_has_role($1, $2, 'member') as member`, [APP_ROLE, SYSTEM_ROLE]);
  if (!is!.member) await q(`grant ${id(SYSTEM_ROLE)} to ${id(APP_ROLE)}`);
  await q(`revoke create on schema public from public`); await q(`grant usage on schema public to ${id(APP_ROLE)}, ${id(SYSTEM_ROLE)}`);
}

/** Puts the rule on every table that lacks it and lets the application in. Changes nothing where all is well, so it is quick and locks nothing. */
export async function protectTables(): Promise<void> {
  const lock = await ownerPool.connect();
  try {
    // Two servers that start together must not make the same account twice. Accounts are shared by all databases of the server, so the lock names them.
    await lock.query(`select pg_advisory_lock(hashtext($1))`, [`isolation ${APP_ROLE}`]);
    await accounts();
    const both = `${id(APP_ROLE)}, ${id(SYSTEM_ROLE)}`;
    for (const t of await tables()) {
      const table = `public.${id(t.name)}`;
      if (!t.key) { if (SHARED[t.name] && !t.app) await q(`grant select, insert, update, delete on ${table} to ${both}`); continue; }
      const rule = `${id(t.key)} = ${AGENCY}`;
      if (t.secured && t.app && ruleStands(t)) continue;
      await q(`do $$ begin
        drop policy if exists agency_only on ${table}; drop policy if exists named_way on ${table};
        create policy agency_only on ${table} for all to ${id(APP_ROLE)} using (${rule}) with check (${rule});
        create policy named_way on ${table} for all to ${id(SYSTEM_ROLE)} using (true) with check (true);
        alter table ${table} enable row level security;
        grant select, insert, update, delete on ${table} to ${both};
      end $$`);
    }
    for (const s of await q<{ name: string }>(`select c.relname as name from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'S' and case when c.relkind = 'S' then not has_sequence_privilege($1, c.oid, 'usage') end`, [APP_ROLE])) await q(`grant usage, select on sequence public.${id(s.name)} to ${both}`);
    // A view reads with the rights of whoever made it unless it is told not to: then the rule of the tables under it counts.
    for (const v of await q<{ name: string; asks: boolean; app: boolean }>(VIEWS, [APP_ROLE])) { if (!v.asks) await q(`alter view public.${id(v.name)} set (security_invoker = true)`); if (!v.app) await q(`grant select on public.${id(v.name)} to ${both}`); }
  } finally { await lock.query(`select pg_advisory_unlock_all()`).catch(() => undefined); lock.release(); }
}
const VIEWS = `select c.relname as name, coalesce('security_invoker=true' = any(c.reloptions), false) as asks, has_table_privilege($1, c.oid, 'select') as app from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'`;
const ruleStands = (t: Table) => t.rules.length === 2 && /^agency_only /.test(t.rules[0]!) && (t.rules[0]!.match(/current_setting\('app\.agency'/g) ?? []).length === 2 && /^agency_only .*\*true$/s.test(t.rules[0]!) && t.rules[1] === 'named_way true true *true';

/** What is wrong with the isolation, in words a builder can act on. The tests fail on any line, and the server writes them to its log. */
export async function isolationProblems(): Promise<string[]> {
  const out: string[] = [];
  for (const t of await tables()) {
    if (!t.key) { if (!SHARED[t.name]) out.push(`Table ${t.name} has no agency_id. Add "agency_id uuid not null references agency(id) on delete cascade", or, when its rows belong to no agency, name it with the reason in src/db/shared-tables.ts.`); }
    else { if (SHARED[t.name]) out.push(`Table ${t.name} has an agency_id and is also named as shared.`); if (!t.secured || !ruleStands(t)) out.push(`Table ${t.name} does not have the agency rule.`); }
  }
  for (const v of await q<{ name: string; asks: boolean }>(VIEWS, [APP_ROLE])) if (!v.asks) out.push(`View ${v.name} would read past the agency rule. Make it "with (security_invoker = true)".`);
  for (const r of await q<{ name: string; kind: string }>(`select c.relname as name, 'Materialized view' as kind from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'm'
    union all select p.proname, 'Function' from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef`)) out.push(`${r.kind} ${r.name} would read past the agency rule, because it works with the owner's rights.`);
  const [a] = await q<{ bypass: boolean; owns: number; inherits: boolean; creates: boolean; truncates: number; system_bypass: boolean }>(
    `select a.rolbypassrls or a.rolsuper or a.rolcreaterole as bypass, (select count(*)::int from pg_class where relowner in (a.oid, s.oid)) as owns, pg_has_role(a.oid, s.oid, 'usage') as inherits,
            has_schema_privilege(a.oid, 'public', 'create') or has_schema_privilege(s.oid, 'public', 'create') as creates, s.rolbypassrls or s.rolsuper or s.rolcanlogin as system_bypass,
            (select count(*)::int from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and (has_table_privilege(a.oid, c.oid, 'truncate') or has_table_privilege(s.oid, c.oid, 'truncate'))) as truncates
       from pg_roles a, pg_roles s where a.rolname = $1 and s.rolname = $2`, [APP_ROLE, SYSTEM_ROLE]);
  if (!a) out.push('The application account does not exist.');
  else {
    if (a.bypass || a.system_bypass) out.push('The application account could get around the agency rule.'); if (a.owns) out.push('The application account owns tables, so it could change their rules.');
    if (a.inherits) out.push('The application account has the access over all agencies without taking it on.'); if (a.creates) out.push('The application account can create tables.'); if (a.truncates) out.push('The application account can empty whole tables.');
  }
  return out;
}
