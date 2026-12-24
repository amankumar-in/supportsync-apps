// The audit trail of an agency as a chain: each entry carries the SHA-256 of the entry before it, so that a changed, removed or inserted entry shows.
// The application's account can only add entries (APPEND_ONLY in db/shared-tables.ts). The links are made a moment after the entries, by one server
// at a time: people who work at the same moment never wait for each other. Every night the whole chain is recomputed (platform-console/health.ts).
// What stays possible is hiding words: when a record gets a sensitive tag, its words leave the trail. The rule below lets words be hidden, never replaced,
// and the entry says so itself. Precedent: the console's own trail (platform-console/access.ts) and the signature events (documents/chain.ts).
import { createHash } from 'node:crypto';
import { query, transaction } from '../db/client.js';
import { across, inAgency } from '../db/scope.js';
import { onOneServer } from '../db/locks.js';
import { now } from '../lib/clock.js';
import { registerDdl, registerTables } from './ddl.js';

registerDdl(
  `create table if not exists audit_link (audit_id bigint primary key, agency_id uuid not null references agency(id) on delete cascade, seq bigint not null, words text not null, hash text not null, unique (agency_id, seq))`,
  `create table if not exists audit_check (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, at timestamptz not null, entries bigint not null, head text, intact boolean not null, broken_at bigint, kind text, hidden bigint not null default 0)`,
  `create index if not exists audit_check_at_idx on audit_check (agency_id, at desc)`,
);

/** What can never change in an entry. The device came later: entries without one keep the sum they had. */
const FACTS = `encode(sha256(convert_to((jsonb_build_array(l.id, l.agency_id, l.user_id, l.user_name, to_char(l.at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US'), l.action, l.object, l.record_id, l.ip, l.user_agent, l.rows, l.outcome, l.role_name, l.session_id, l.grant_id) || case when l.device_id is null then '[]'::jsonb else jsonb_build_array(l.device_id) end)::text, 'UTF8')), 'hex')`;
/** Its words, which can be hidden later. */
const WORDS = `encode(sha256(convert_to(jsonb_build_array(l.record_label, l.summary, l.reason, l.changes, l.member_id)::text, 'UTF8')), 'hex')`;

// Whose entry it is about, for "who opened this record". A restricted record is not brought into connection with a member here.
registerTables(async function auditRules() {
  await query(`create or replace function audit_about() returns trigger language plpgsql as $f$ begin
      if new.member_id is not null or new.restricted or new.record_id is null or new.record_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return new; end if;
      if new.object = 'member' then new.member_id := new.record_id::uuid; return new; end if;
      if exists (select 1 from pg_attribute where attrelid = to_regclass('public.o_' || new.object) and attname = 'member_id' and not attisdropped) then
        execute format('select member_id from public.%I where id = $1', 'o_' || new.object) into new.member_id using new.record_id::uuid; end if;
      return new; end $f$;
    create or replace function audit_kept() returns trigger language plpgsql as $f$
      declare free text[] := array['changes','record_label','sealed_changes','summary','reason','restricted','reworded_at','member_id']; hidden jsonb := '{"from": "(hidden)", "to": "(hidden)"}'; begin
      if to_jsonb(new) - free is distinct from to_jsonb(old) - free then raise exception 'An entry of the audit trail cannot be changed' using errcode = 'SS010'; end if;
      if (new.record_label is distinct from old.record_label and new.record_label <> 'Restricted record' and new.record_label !~ '^Open restricted [a-z]+ [A-Z0-9-]+$')
        or (new.summary is distinct from old.summary and (new.summary is null or new.summary <> regexp_replace(old.summary, ':.*$', '')))
        or (new.reason is distinct from old.reason and new.reason is not null)
        or (old.sealed_changes is not null and new.sealed_changes is distinct from old.sealed_changes)
        or (old.restricted and new.restricted is not true)
        or (new.member_id is distinct from old.member_id and new.member_id is not null)
        or exists (select 1 from jsonb_object_keys(coalesce(old.changes, '{}'::jsonb)) k where not coalesce(new.changes, '{}'::jsonb) ? k)
        or exists (select 1 from jsonb_each(coalesce(new.changes, '{}'::jsonb)) e where e.value <> hidden and e.value is distinct from old.changes -> e.key)
        then raise exception 'Words in the audit trail can be hidden, not changed' using errcode = 'SS010'; end if;
      if new.restricted then new.member_id := null; end if;
      if to_jsonb(new) is distinct from to_jsonb(old) then new.reworded_at := coalesce(old.reworded_at, clock_timestamp()); end if;
      return new; end $f$;
    -- After zz_seal, which hides the words of a restricted record: triggers run by name.
    drop trigger if exists zzy_about on audit_log; create trigger zzy_about before insert on audit_log for each row execute function audit_about();
    drop trigger if exists zzz_kept on audit_log; create trigger zzz_kept before update on audit_log for each row execute function audit_kept();`);
});

const step = (prev: string | null, facts: string, words: string) => createHash('sha256').update(`${prev ?? ''}\n${facts}\n${words}`).digest('hex');
const AT_ONCE = 5000;
/** An entry gets its number when its work starts and is seen when that work ends, so a few come late. The nightly check finds what came later still. */
const LATE = 5000;

/** Links what is not in the chain yet. `all` looks at every entry instead of the newest ones. */
async function linkAgency(agencyId: string, all = false): Promise<number> {
  let made = 0;
  for (;;) {
    const n = await inAgency(agencyId, () => transaction(async (q) => {
      const [last] = await q<{ seq: number; hash: string; top: number }>(`select seq, hash, (select max(audit_id) from audit_link where agency_id = $1) as top from audit_link where agency_id = $1 order by seq desc limit 1`, [agencyId]);
      const rows = await q<{ id: number; facts: string; words: string }>(
        `select l.id, ${FACTS} as facts, ${WORDS} as words from audit_log l where l.agency_id = $1 and l.id > $2 and not exists (select 1 from audit_link k where k.audit_id = l.id) order by l.id limit ${AT_ONCE}`, [agencyId, all || !last ? 0 : last.top - LATE]);
      if (!rows.length) return 0;
      let prev = last?.hash ?? null; const hashes = rows.map((r) => (prev = step(prev, r.facts, r.words)));
      await q(`insert into audit_link (audit_id, agency_id, seq, words, hash) select i, $1, $2 + n, w, h from unnest($3::bigint[], $4::text[], $5::text[]) with ordinality u(i, w, h, n)`, [agencyId, last?.seq ?? 0, rows.map((r) => r.id), rows.map((r) => r.words), hashes]);
      return rows.length;
    }));
    made += n; if (n < AT_ONCE) return made;
  }
}

export interface ChainResult { intact: boolean; entries: number; hidden: number; broken_at: number | null; kind: 'missing' | 'changed' | 'order' | 'cut' | null }
/** Recomputes the chain of one agency from its first entry. */
export async function verifyAuditChain(agencyId: string): Promise<ChainResult> {
  return inAgency(agencyId, async () => {
    let prev: string | null = null; let seq = 0; let hidden = 0; const bad = (kind: ChainResult['kind'], at: number | null): ChainResult => ({ intact: false, entries: seq, hidden, broken_at: at, kind });
    const [before] = await query<{ entries: number; head: string | null }>(`select entries, head from audit_check where agency_id = $1 and intact order by at desc limit 1`, [agencyId]);
    for (;;) {
      const rows: Array<{ audit_id: number; seq: number; words: string; hash: string; id: number | null; facts: string; now_words: string; hid: boolean }> = await query(
        `select k.audit_id, k.seq, k.words, k.hash, l.id, ${FACTS} as facts, ${WORDS} as now_words, l.reworded_at is not null as hid from audit_link k left join audit_log l on l.id = k.audit_id where k.agency_id = $1 and k.seq > $2 order by k.seq limit ${AT_ONCE}`, [agencyId, seq]);
      for (const r of rows) {
        if (r.seq !== seq + 1) return bad('missing', r.audit_id); if (r.id === null) return bad('missing', r.audit_id);
        if (r.hid) hidden++; else if (r.words !== r.now_words) return bad('changed', r.audit_id);
        if (r.hash !== step(prev, r.facts, r.words)) return bad('changed', r.audit_id);
        prev = r.hash; seq = r.seq; if (before && seq === before.entries && before.head !== prev) return bad('order', r.audit_id);
      }
      if (rows.length < AT_ONCE) break;
    }
    // Entries at the end that were taken away together with their links are missed by nothing but the last check.
    if (before && seq < before.entries) return bad('cut', null);
    return { intact: true, entries: seq, hidden, broken_at: null, kind: null };
  });
}

/** Every night, for one agency: what is left is linked, the chain is recomputed, and the result is kept. */
export async function checkAuditChain(agencyId: string): Promise<ChainResult> {
  await linkAgency(agencyId, true); const r = await verifyAuditChain(agencyId);
  await inAgency(agencyId, async () => { const [head] = await query<{ hash: string }>(`select hash from audit_link where agency_id = $1 and seq = $2`, [agencyId, r.entries]);
    await query(`insert into audit_check (agency_id, at, entries, head, intact, broken_at, kind, hidden) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [agencyId, now(), r.entries, head?.hash ?? null, r.intact, r.broken_at, r.kind, r.hidden]); });
  return r;
}

/** Every minute: the new entries of all agencies. */
export const linkNewEntries = (): Promise<boolean> => onOneServer('audit chain', async () => {
  const agencies = await across('jobs', () => query<{ id: string }>(`select a.id from agency a where exists (select 1 from audit_log l where l.agency_id = a.id and l.id > coalesce((select max(k.audit_id) from audit_link k where k.agency_id = a.id), 0) - ${LATE} and not exists (select 1 from audit_link k where k.audit_id = l.id))`));
  for (const a of agencies) await linkAgency(a.id);
});
