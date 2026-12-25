// Which statements about tables this database has seen, so that a start repeats only what a release changed. A start used to ask the database about 8,700 things that were already there, while nobody could work.
// Kept is the list of the last complete start. What is missing in it runs; what stands in it is left out, unless something that ran just now made a function, trigger or view of the same name.
// The list counts only while the tables, functions, triggers and rules are exactly as that start left them (`print`): after an earlier release, a restored backup or work by hand, everything runs once.
// The list lies in the same database, so a copy of the database knows its own state. Precedent: repeatable migrations, which Flyway runs again only when their checksum changed.
import { createHash } from 'node:crypto';
import { APP_ROLE } from './accounts.js';
import { ownerPool } from './owner.js';

const keyOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 20);
/** These add and never replace: they can be left out in any order. */
const ADDS = /^(?:create table if not exists|create (?:unique )?index if not exists|create extension if not exists|alter table \S+ add column if not exists)\b/i;
/** A question, or work of one moment: never left out. */
const alwaysAsks = (text: string) => /^\s*(?:--[^\n]*\n\s*)*(?:select|with|insert|update|delete)\b/i.test(text) && !LOCK.test(text);
const LOCK = /^\s*select pg_advisory_xact_lock\(\d+\);/i;
const onlyAdds = (text: string) => !/\$/.test(text) && text.replace(LOCK, '').split(';').map((s) => s.trim()).filter(Boolean).every((s) => ADDS.test(s));
/** The functions, triggers, views and rules that a statement makes or removes. */
const namesIn = (text: string) => [...text.matchAll(/\b(?:function|trigger|view|policy|constraint)\s+(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?"?(\w+)/gi)].map((m) => m[1]!.toLowerCase());

/** Everything that statements about tables can make, as it stands now, in one short text. */
const PRINT = `select md5(string_agg(x, '|' order by x)) as print from (
  select concat_ws('.', 'column', c.relname, a.attname, a.attnotnull, a.attgenerated, format_type(a.atttypid, a.atttypmod), md5(pg_get_expr(d.adbin, d.adrelid))) as x
    from pg_attribute a join pg_class c on c.oid = a.attrelid left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v') and a.attnum > 0 and not a.attisdropped
  union all select concat_ws('.', 'table', relname, relkind, relrowsecurity, relforcerowsecurity, relacl, case when relkind = 'v' then md5(pg_get_viewdef(oid)) end) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'S')
  union all select concat_ws('.', 'function', proname, pg_get_function_identity_arguments(p.oid), md5(pg_get_functiondef(p.oid)), proacl) from pg_proc p
    where pronamespace = 'public'::regnamespace and prokind <> 'a' and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  union all select concat_ws('.', 'trigger', tgenabled, md5(pg_get_triggerdef(oid))) from pg_trigger where not tgisinternal
  union all select concat_ws('.', 'index', md5(pg_get_indexdef(i.indexrelid))) from pg_index i join pg_class c on c.oid = i.indexrelid where c.relnamespace = 'public'::regnamespace
  union all select concat_ws('.', 'constraint', conrelid::regclass, conname, md5(pg_get_constraintdef(oid))) from pg_constraint where connamespace = 'public'::regnamespace
  union all select concat_ws('.', 'rule', polrelid::regclass, polname, polcmd, polroles::regrole[], md5(pg_get_expr(polqual, polrelid)), md5(pg_get_expr(polwithcheck, polrelid))) from pg_policy) everything`;
/** The accounts belong to it: rules that name another account protect nobody. */
const printOf = async () => `${APP_ROLE} ${(await ownerPool.query<{ print: string }>(PRINT)).rows[0]!.print}`;

export interface SchemaLedger { /** Whether this statement can be left out. Asked right before it would run. */ skips: (text: string) => Promise<boolean>; /** How many ran because they were new. */ ran: () => number; finish: () => Promise<void> }

export async function openLedger(): Promise<SchemaLedger> {
  await ownerPool.query(`create table if not exists schema_made (id int primary key default 1 check (id = 1), statements text[] not null, print text not null, made_at timestamptz not null default now());
    create table if not exists start_mark (key text primary key, mark text not null, at timestamptz not null default now())`);
  const { rows: [kept] } = await ownerPool.query<{ statements: string[]; print: string }>(`select statements, print from schema_made`); const before = new Set(kept && kept.print === (await printOf()) ? kept.statements : []);
  const seen = new Set<string>(); const touched = new Set<string>(); let ran = 0; let all = false; let open = false;
  return {
    async skips(text) {
      if (alwaysAsks(text)) return false;
      const key = keyOf(text); const adds = onlyAdds(text); seen.add(key);
      if (before.has(key) && !all && (adds || !namesIn(text).some((n) => touched.has(n)))) return true;
      // From here until the end the list on file would not be true any more: a start that breaks off is followed by a complete one. The marks of the start steps (startup.ts) go with it.
      if (!open) { open = true; await ownerPool.query(`delete from schema_made; delete from start_mark`); }
      ran += 1; if (!adds) { for (const n of namesIn(text)) touched.add(n); if (/\bcascade\b/i.test(text.replace(/on (?:delete|update) cascade/gi, ''))) all = true; }
      return false;
    },
    ran: () => ran,
    async finish() {
      if (ran || seen.size !== before.size) await ownerPool.query(`insert into schema_made (id, statements, print, made_at) values (1, $1, $2, clock_timestamp()) on conflict (id) do update set statements = excluded.statements, print = excluded.print, made_at = excluded.made_at`, [[...seen], await printOf()]);
    },
  };
}
