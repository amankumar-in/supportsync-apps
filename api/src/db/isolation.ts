// The database keeps agencies apart by itself: every table with an agency's rows has a rule that shows, changes and accepts only the rows of
// the agency that is set for the transaction. New tables get the rule at start-up without anyone asking (platform/ddl.ts), and the application
// account is let in only after the rule stands, so a table that was forgotten is closed, not open.
// Precedents: PostgreSQL row-level security as AWS and Supabase describe it for shared tables, and Salesforce's organization ID on every row.
import { APPEND_ONLY, CHILDREN, COMMON_ROWS, SHARED } from './shared-tables.js';
import pg from 'pg';
import { TAG_FUNCTIONS } from './tags.js';
import { APP_ROLE, SYSTEM_ROLE, appPassword, appUrl, appUrlGiven } from './accounts.js';
import { ownerPool } from './owner.js';

const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await ownerPool.query(text, params)).rows as T[];
const id = (name: string) => `"${name.replace(/"/g, '""')}"`;
/** The agency of the transaction, or nothing. Compared with the column directly, so that the index on the agency is used. */
const AGENCY = `(nullif(current_setting('app.agency', true), ''))::uuid`;

interface Table { name: string; key: 'agency_id' | 'id' | null; /** The columns that say for which member, and for which record, the tags must be open, on a table whose rows can have tags. */ /** The column that says whether a row is about a member; such rows are closed to SupportSync's own staff. */ person: 'id' | 'member_id' | null; tagged: string | null; record: string | null; secured: boolean; rules: string[]; app: boolean; /** Work inside an agency may change it. */ writes: boolean; system: boolean }
const tables = () => q<Table>(
  `select c.relname as name, c.relrowsecurity as secured, has_table_privilege($1, c.oid, 'select') as app, has_table_privilege($1, c.oid, 'insert, update, delete') as writes, has_table_privilege($2, c.oid, 'select') as system,
          case when c.relname = 'agency' then 'id' when exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'agency_id' and not a.attisdropped) then 'agency_id' end as key,
          case when c.relname = 'o_member' then 'id' when exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'member_id' and not a.attisdropped) then 'member_id' end as person,
          (select case when exists (select 1 from pg_attribute b where b.attrelid = c.oid and b.attname = 'member_of_tags' and not b.attisdropped) then 'member_of_tags' else 'member_id' end from pg_attribute a where a.attrelid = c.oid and a.attname = 'sensitive_tags' and not a.attisdropped) as tagged,
          (select a.attname from pg_attribute a where a.attrelid = c.oid and not a.attisdropped and a.attname = case when exists (select 1 from pg_attribute b where b.attrelid = c.oid and b.attname = 'member_of_tags' and not b.attisdropped) then 'record_of_tags' else 'id' end) as record,
          coalesce((select array_agg(p.polname::text || ' ' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') || ' ' || p.polcmd::text || p.polpermissive::text order by p.polname) from pg_policy p
            where p.polrelid = c.oid and (0::oid = any(p.polroles) or exists (select 1 from pg_roles r where r.oid = any(p.polroles) and r.rolname in ($1, $2)))), '{}') as rules -- A rule for another account, left by a start with other settings, protects nobody here.
     from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1`, [APP_ROLE, SYSTEM_ROLE]);

async function accounts(): Promise<void> {
  const have = new Set((await q<{ rolname: string }>(`select rolname from pg_roles where rolname = any($1)`, [[APP_ROLE, SYSTEM_ROLE]])).map((r) => r.rolname));
  if (!have.has(SYSTEM_ROLE)) await q(`create role ${id(SYSTEM_ROLE)} nologin nosuperuser nobypassrls nocreatedb nocreaterole`);
  // Its password is made of letters, digits, "-" and "_" only.
  if (!appUrlGiven && !have.has(APP_ROLE)) await q(`create role ${id(APP_ROLE)} login noinherit nosuperuser nobypassrls nocreatedb nocreaterole password '${appPassword}'`);
  // Later starts set only what an account that may make accounts, and is no superuser, is allowed to set. What the account must not be is looked at before the first request (checkServingAccount).
  else if (!appUrlGiven) await q(`alter role ${id(APP_ROLE)} login noinherit password '${appPassword}'`);
  else if (!have.has(APP_ROLE)) throw new Error('The account in DATABASE_APP_URL does not exist on the database server');
  // Not inherited: the application account has the wider access only while it has taken it on.
  const [is] = await q<{ member: boolean }>(`select pg_has_role($1, $2, 'member') as member`, [APP_ROLE, SYSTEM_ROLE]);
  if (!is!.member) await q(`grant ${id(SYSTEM_ROLE)} to ${id(APP_ROLE)}`);
  await q(`revoke create on schema public from public`); await q(`grant usage on schema public to ${id(APP_ROLE)}, ${id(SYSTEM_ROLE)}`);
}

/** A row under a parent gets the parent's agency, whoever writes it. */
async function keyChildren(): Promise<void> {
  await q(`create or replace function agency_from_parent() returns trigger language plpgsql as $f$ begin
    execute format('select agency_id from public.%I where id = ($1).%I', tg_argv[0], tg_argv[1]) into new.agency_id using new; return new; end $f$`);
  const have = new Map((await q<{ name: string; keyed: boolean; ready: boolean }>(`select c.relname as name, coalesce(a.attnotnull, false) as ready, a.attname is not null as keyed from pg_class c left join pg_attribute a on a.attrelid = c.oid and a.attname = 'agency_id' and not a.attisdropped where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'`)).map((t) => [t.name, t]));
  // Parents first: a task of a project is itself the parent of its reminders.
  const todo = Object.entries(CHILDREN).filter(([name, c]) => have.has(name) && have.has(c.parent) && !have.get(name)!.ready).sort(([, a], [, b]) => Number(a.parent in CHILDREN) - Number(b.parent in CHILDREN));
  for (const [name, { parent, by }] of todo) {
    const table = `public.${id(name)}`;
    if (!have.get(name)!.keyed) await q(`begin; alter table ${table} add column agency_id uuid references agency(id) on delete cascade;
      create trigger agency_from_parent before insert or update of ${id(by)} on ${table} for each row execute function agency_from_parent('${parent}', '${by}');
      update ${table} c set agency_id = p.agency_id from public.${id(parent)} p where p.id = c.${id(by)};
      create index on ${table} (agency_id); commit`);
    // A row whose parent is gone keeps no agency and is seen by none. Only when there is no such row can the key be required.
    const [left] = await q<{ n: number }>(`select count(*)::int as n from ${table} where agency_id is null`);
    if (!left!.n) await q(`alter table ${table} alter column agency_id set not null`);
  }
}

/** Puts the rule on every table that lacks it and lets the application in. Changes nothing where all is well, so it is quick and locks nothing. */
export async function protectTables(): Promise<void> {
  const lock = await ownerPool.connect();
  try {
    // Two servers that start together must not make the same account twice. Accounts are shared by all databases of the server, so the lock names them.
    await lock.query(`select pg_advisory_lock(hashtext($1))`, [`isolation ${APP_ROLE}`]);
    await accounts(); await keyChildren();
    const both = `${id(APP_ROLE)}, ${id(SYSTEM_ROLE)}`;
    if (!(await q(`select 1 where to_regprocedure('public.ss_no_operator(uuid)') is not null`)).length) await q(TAG_FUNCTIONS);
    for (const t of await tables()) {
      const table = `public.${id(t.name)}`;
      if (!t.key) { const who = SHARED[t.name]?.[0]; if (who === 'people') { await protectPeople(t, both); continue; } if (who && !(who === 'everyone' ? t.app : t.system)) await q(`grant select, insert, update, delete on ${table} to ${who === 'everyone' ? both : id(SYSTEM_ROLE)}`);
        if (who === 'read' && (!t.app || t.writes)) await q(`revoke insert, update, delete on ${table} from ${id(APP_ROLE)}; grant select on ${table} to ${id(APP_ROLE)}`); continue; }
      const rule = `${id(t.key)} = ${AGENCY}`;
      if (t.secured && t.app && ruleStands(t)) continue;
      await q(`do $$ begin
        drop policy if exists agency_only on ${table}; drop policy if exists named_way on ${table};
        create policy agency_only on ${table} for all to ${id(APP_ROLE)} using (${rule}) with check (${rule});
        create policy named_way on ${table} for all to ${id(SYSTEM_ROLE)} using (true) with check (true);
        drop policy if exists common_rows on ${table}; ${COMMON_ROWS[t.name] ? `create policy common_rows on ${table} for select to ${id(APP_ROLE)} using (agency_id is null);` : ''}
        drop policy if exists tagged_rows on ${table}; ${t.tagged ? `create policy tagged_rows on ${table} as restrictive for all to ${both} using (${tagRule(t)}) with check (${tagRule(t)});` : ''}
        drop policy if exists no_operator on ${table}; ${t.key && t.person ? `create policy no_operator on ${table} as restrictive for all to ${both} using (${operatorRule(t.person)}) with check (true);` : ''}
        alter table ${table} enable row level security;
        grant select, insert, update, delete on ${table} to ${both};
      end $$`);
    }
    // What is only added to: the right to change and delete goes, for both accounts, at every start.
    // A release may name a column that its own start-up is yet to add: it is left out now, and allowed when this runs again after the tables are made.
    for (const [name, named] of Object.entries(APPEND_ONLY)) {
      const there = new Set((await q<{ column_name: string }>(`select column_name from information_schema.columns where table_schema = 'public' and table_name = $1`, [name])).map((c) => c.column_name)); if (!there.size) continue;
      const columns = named.filter((c) => there.has(c)); await q(`revoke update, delete, truncate on public.${id(name)} from ${both}; ${columns.length ? `grant update (${columns.map(id).join(', ')}) on public.${id(name)} to ${both}` : ''}`);
    }
    for (const s of await q<{ name: string }>(`select c.relname as name from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'S' and case when c.relkind = 'S' then not has_sequence_privilege($1, c.oid, 'usage') end`, [APP_ROLE])) await q(`grant usage, select on sequence public.${id(s.name)} to ${both}`);
    // A view reads with the rights of whoever made it unless it is told not to: then the rule of the tables under it counts.
    for (const v of await q<{ name: string; asks: boolean; app: boolean }>(VIEWS, [APP_ROLE])) { if (!v.asks) await q(`alter view public.${id(v.name)} set (security_invoker = true)`); if (!v.app) await q(`grant select on public.${id(v.name)} to ${both}`); }
  } finally { await lock.query(`select pg_advisory_unlock_all()`).catch(() => undefined); lock.release(); }
}
/** A sign-in can belong to people of several agencies, so its table has no agency. Work inside one sees who works there or did, the people of its member website, the person who asks and the product
 *  itself: a name asked for by any other ID is not there. Finding an account by its email is work of the sign-in, with that way. The membership is looked up under its own agency rule. */
const PEOPLE = `(id = current_setting('app.user', true)) or (id = 'system-automation') or (exists (select 1 from public.membership m where m.user_id = "user".id and m.agency_id = ${AGENCY})) or case when coalesce(current_setting('app.operator', true), '') = '' then exists (select 1 from public.portal_account p where p.user_id = "user".id and p.agency_id = ${AGENCY}) else false end`;
const peopleStand = (t: Table) => t.secured && t.rules.length === 2 && t.rules.some((r) => /^named_way true true \*true$/.test(r)) && t.rules.some((r) => r.startsWith('people_of_agency ') && /membership/.test(r) && /portal_account/.test(r) && /app\.user/.test(r));
async function protectPeople(t: Table, both: string): Promise<void> {
  const table = `public.${id(t.name)}`; if (peopleStand(t) && t.app && t.system) return;
  // The first start makes the member website's table after this ran; the rule follows when this runs again.
  if (!(await q(`select 1 where to_regclass('public.portal_account') is not null and to_regclass('public.membership') is not null`)).length) return;
  await q(`do $$ begin
    drop policy if exists people_of_agency on ${table}; drop policy if exists named_way on ${table};
    create policy people_of_agency on ${table} for all to ${id(APP_ROLE)} using (${PEOPLE}) with check (${PEOPLE});
    create policy named_way on ${table} for all to ${id(SYSTEM_ROLE)} using (true) with check (true);
    alter table ${table} enable row level security; grant select, insert, update, delete on ${table} to ${both};
  end $$`);
}
const VIEWS = `select c.relname as name, coalesce('security_invoker=true' = any(c.reloptions), false) as asks, has_table_privilege($1, c.oid, 'select') as app from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'`;
/** Most rows have no tag, and are done with the first half. */
const tagRule = (t: Table) => `sensitive_tags is null or ss_tags_open(${t.tagged}, sensitive_tags)${t.record ? ` or ss_tags_open(${t.record}, sensitive_tags)` : ''}`;
const ruleStands = (t: Table) => agencyRuleStands({ ...t, rules: t.rules.filter((r) => !/^(tagged_rows|no_operator) /.test(r)) }) && tagRuleStands(t) && operatorRuleStands(t);
/** Refused aloud, so that nothing is ever read as "no such record". The setting is asked first because it costs less than the function. */
const operatorRule = (column: string) => `${column} is null or coalesce(current_setting('app.operator', true), '') = '' or ss_no_operator(${column})`;
const operatorRuleStands = (t: Table) => { const r = t.rules.filter((x) => x.startsWith('no_operator ')); return t.person ? r.length === 1 && r[0] === `no_operator ((${t.person} IS NULL) OR (COALESCE(current_setting('app.operator'::text, true), ''::text) = ''::text) OR ss_no_operator(${t.person})) true *false` : r.length === 0; };
const tagRuleStands = (t: Table) => { const r = t.rules.filter((x) => x.startsWith('tagged_rows ')); const rule = `((sensitive_tags IS NULL) OR ss_tags_open(${t.tagged}, sensitive_tags)${t.record ? ` OR ss_tags_open(${t.record}, sensitive_tags)` : ''})`; return t.tagged ? r.length === 1 && r[0] === `tagged_rows ${rule} ${rule} *false` : r.length === 0; };
const agencyRuleStands = (t: Table) => t.rules.length === (COMMON_ROWS[t.name] ? 3 : 2) && (!COMMON_ROWS[t.name] || /^common_rows \(agency_id IS NULL\) +rtrue$/.test(t.rules[1]!)) && /^agency_only /.test(t.rules[0]!) && (t.rules[0]!.match(/current_setting\('app\.agency'/g) ?? []).length === 2 && /^agency_only .*\*true$/s.test(t.rules[0]!) && t.rules.at(-1) === 'named_way true true *true';

/** The server does not start: the account that would serve requests is not the limited one. It never goes on with the account that owns the tables. */
export class NotIsolated extends Error { constructor(reasons: string[]) { super(`The server did not start, because the database would not keep agencies apart.\n${reasons.map((r) => `- ${r}`).join('\n')}\nWhat is needed: docs/setup/database-accounts.md`); } }
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Makes the limited account and puts the rules on the tables, or says why the server cannot start. */
export async function prepareAccounts(): Promise<void> {
  await protectTables().catch((error: unknown) => {
    const denied = (error as { code?: string }).code === '42501';
    throw new NotIsolated([denied ? `The account in DATABASE_URL may not make the second database account ${APP_ROLE} (${reason(error)}). Give it CREATEROLE, or make the account by hand and name it in DATABASE_APP_URL.` : `The second database account ${APP_ROLE} could not be made ready: ${reason(error)}`]);
  });
  await checkServingAccount();
}

/** Signs in the way requests do and looks at what that account is and what it sees. Run at every start, before the first request. */
export async function checkServingAccount(url = appUrl()): Promise<void> {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15_000 });
  try { await client.connect(); } catch (error) { throw new NotIsolated([`The second database account ${APP_ROLE} could not sign in: ${reason(error)}`]); }
  try {
    const wrong: string[] = [];
    const { rows: [me] } = await client.query<{ name: string; first: boolean; superuser: boolean; bypass: boolean; makes: boolean; owns: number; stronger: string[] }>(
      `select r.rolname as name, r.rolname = $1 as first, r.rolsuper as superuser, r.rolbypassrls as bypass, r.rolcreaterole as makes, (select count(*)::int from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and pg_has_role(r.oid, c.relowner, 'member')) as owns,
              coalesce((select array_agg(o.rolname::text) from pg_roles o where o.oid <> r.oid and pg_has_role(r.oid, o.oid, 'member') and (o.rolsuper or o.rolbypassrls or o.rolcreaterole)), '{}') as stronger from pg_roles r where r.rolname = session_user`, [(await q<{ name: string }>('select session_user::text as name'))[0]!.name]);
    if (!me) throw new NotIsolated(['The account that serves requests could not be found.']);
    if (me.first) wrong.push('Requests would run on the account that owns the tables (DATABASE_URL).');
    if (me.superuser) wrong.push(`The account ${me.name} is a superuser, so no rule on a row counts for it.`);
    if (me.bypass) wrong.push(`The account ${me.name} may bypass the rules on rows.`);
    if (me.makes) wrong.push(`The account ${me.name} may make accounts.`);
    if (me.owns) wrong.push(`The account ${me.name} owns ${me.owns} tables, so it could take their rules away.`);
    if (me.stronger.length) wrong.push(`The account ${me.name} can take on ${me.stronger.join(', ')}.`);
    // No agency is named here, so every table that belongs to agencies must look empty.
    const kept = (await tables()).filter((t) => t.key && t.app && !COMMON_ROWS[t.name]);
    if (kept.length && !me.superuser) {
      const { rows } = await client.query<{ name: string }>(kept.map((t) => `select '${t.name}' as name where exists (select 1 from public.${id(t.name)})`).join(' union all '));
      if (rows.length) wrong.push(`Without an agency the account still sees rows in: ${rows.slice(0, 10).map((r) => r.name).join(', ')}${rows.length > 10 ? ` and ${rows.length - 10} more` : ''}.`);
    }
    if (wrong.length) throw new NotIsolated(wrong);
  } finally { await client.end().catch(() => undefined); }
}

/** What is wrong with the isolation, in words a builder can act on. The tests fail on any line, and the server writes them to its log. */
export async function isolationProblems(): Promise<string[]> {
  const out: string[] = [];
  for (const t of await tables()) {
    if (!t.key) { if (!SHARED[t.name]) out.push(`Table ${t.name} has no agency_id. Add "agency_id uuid not null references agency(id) on delete cascade", or, when its rows belong to no agency, name it with the reason in src/db/shared-tables.ts.`); else if (SHARED[t.name]![0] === 'people' && !peopleStand(t)) out.push(`Table ${t.name} does not have the rule for people of an agency.`); else if (SHARED[t.name]![0] === 'ways' && t.app) out.push(`Table ${t.name} is open to work inside an agency, and should not be.`); else if (SHARED[t.name]![0] === 'read' && t.writes) out.push(`Table ${t.name} can be changed by work inside an agency, and should only be read there.`); }
    else { if (SHARED[t.name]) out.push(`Table ${t.name} has an agency_id and is also named as shared.`); if (!t.secured || !ruleStands(t)) out.push(`Table ${t.name} does not have the agency rule.`); }
  }
  for (const name of Object.keys(APPEND_ONLY)) for (const role of [APP_ROLE, SYSTEM_ROLE]) {
    const [r] = await q<{ bad: boolean }>(`select has_table_privilege($1, c.oid, 'update') or has_table_privilege($1, c.oid, 'delete') as bad from pg_class c where c.oid = to_regclass($2)`, [role, `public.${name}`]);
    if (r?.bad) out.push(`Table ${name} is only added to, but the application account may change or delete its rows.`);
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
