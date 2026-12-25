// The record of every use of the AI: who asked, for whom, which edition of the rules was read and cited, which version answered, how it ended and what
// became of the draft (PLAT-263). It can point at members, so it follows their access. A finished entry cannot be changed, and each night the new ones are
// sealed with one sum in the audit trail, which is a chain (PLAT-264). Precedent: Microsoft Purview's audit records for Copilot interactions.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { query } from '../../db/client.js';
import { closedTags, inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { HttpError } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { registerDdl, registerTables } from '../../platform/ddl.js';
import { PROGRAMS } from '../platform-console/registry.js';
import '../assistant/store.js';
import { aiVersion } from './version.js';

registerDdl(
  `alter table assistant_run alter column conversation_id drop not null`, `alter table assistant_run add column if not exists kind text`,
  `alter table assistant_run add column if not exists outcome text, add column if not exists members uuid[] not null default '{}', add column if not exists cells jsonb not null default '[]', add column if not exists sources jsonb not null default '[]', add column if not exists knowledge timestamptz, add column if not exists record_type text, add column if not exists record_id text, add column if not exists draft_type text, add column if not exists draft_id uuid, add column if not exists restricted boolean not null default false, add column if not exists seal uuid`,
  `create index if not exists assistant_run_seal_idx on assistant_run (agency_id, seal)`,
);
// A finished entry stays as it is. Only the seal comes later, once.
registerTables(async function aiLogRules() {
  await query(`create or replace function ai_run_kept() returns trigger language plpgsql as $f$ begin
      if old.ended_at is null and new.seal is null then return new; end if;
      if old.seal is null and old.ended_at is not null and to_jsonb(new) - 'seal' = to_jsonb(old) - 'seal' then return new; end if;
      raise exception 'A finished entry of the AI log cannot be changed' using errcode = 'SS010'; end $f$;
    drop trigger if exists ai_run_kept on assistant_run; create trigger ai_run_kept before update on assistant_run for each row execute function ai_run_kept();`);
});

/** How a request ended. */
export type Outcome = 'answered' | 'fallback' | 'refused' | 'asked' | 'waiting' | 'stopped' | 'failed';
/** A passage of a rule that was read for an answer, and whether the answer cites it. */
export interface Source { source_id: string; page: number | null; cited: boolean }

const drafting = new AsyncLocalStorage<{ type: 'ai_draft' | 'visit_scribe'; id: string }>();
/** Everything asked of the AI inside belongs to this draft. */
export const forDraft = <T>(type: 'ai_draft' | 'visit_scribe', id: string, run: () => Promise<T>): Promise<T> => drafting.run({ type, id }, run);

/** The day the guidance library last changed: which rules an answer could have been made from. */
const knowledge = async (): Promise<Date | null> => (await query<{ at: Date | null }>(`select max(approved_at) as at from guidance_source where status = 'active'`))[0]?.at ?? null;

export interface Start { agencyId: string; userId: string; role: string; kind?: string | null; conversationId?: string | null; about?: { object: string; id: string } | null; /** An opened record with a sensitive tag was read. The entry then names nobody. */ restricted?: boolean; version?: string }
export async function startRun(i: Start): Promise<string> {
  const d = drafting.getStore(); const about = i.restricted ? null : i.about;
  const [r] = await query<{ id: string }>(`insert into assistant_run (agency_id, conversation_id, user_id, role_key, status, config, kind, started_at, knowledge, record_type, record_id, draft_type, draft_id, restricted) values ($1,$2,$3,$4,'running',$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
    [i.agencyId, i.conversationId ?? null, i.userId, i.role, i.version ?? aiVersion(), i.kind ?? null, now(), await knowledge(), about?.object ?? null, about?.id ?? null, d?.type ?? null, d?.id ?? null, i.restricted ?? false]);
  return r!.id;
}
export interface End { status: string; outcome: Outcome; error?: string | null; model: string | null; used: { input: number; cached: number; output: number }; members?: Iterable<string>; sources?: Source[] }
export async function endRun(agencyId: string, id: string, e: End): Promise<void> {
  const members = [...new Set(e.members ?? [])]; const [run] = await query<{ restricted: boolean }>(`select restricted from assistant_run where id = $1 and agency_id = $2`, [id, agencyId]); const named = run?.restricted ? [] : members;
  await query(`update assistant_run set status = $2, outcome = $3, error = $4, model = $5, input_tokens = $6, cached_tokens = $7, output_tokens = $8, ended_at = $9, members = $10::uuid[], cells = $11, sources = $12 where id = $1 and ended_at is null`,
    [id, e.status, e.outcome, e.error ?? null, e.model, e.used.input, e.used.cached, e.used.output, now(), named, JSON.stringify(await cellsOf(agencyId, named)), JSON.stringify(e.sources ?? [])]);
}
/** The health plans and programs of the open cases of these members, for a request about a few of them. A restricted case is left out without a word. */
async function cellsOf(agencyId: string, members: string[]): Promise<Array<{ plan: string; program: string }>> {
  if (!members.length || members.length > 5) return [];
  const rows = await closedTags(() => query<{ plan: string; type: string }>(`select distinct y.name as plan, p.type from o_episode e join o_payer y on y.id = e.payer_id join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = any($2::uuid[]) and e.deleted_at is null and coalesce(e.stage, '') <> 'closed' order by 1, 2`, [agencyId, members]));
  return rows.map((r) => ({ plan: r.plan, program: PROGRAMS.find((p) => p.recordType === r.type)?.name ?? '' })).filter((r) => r.program);
}

// ---------- Not too many at once ----------

export const PER_MINUTE = { person: 20, agency: 300 };
/** One person cannot take the place of everybody else, and one agency not that of the others. Parts of one larger piece of work (a draft, a note of a session) count for the work and not here. */
export async function assertPace(agencyId: string, userId: string): Promise<void> {
  const [n] = await query<{ mine: number; all: number }>(`select count(*) filter (where user_id = $2)::int as mine, count(*)::int as all from assistant_run where agency_id = $1 and started_at > $3 and started_at <= $4 and (kind is null or kind !~ '^(draft_|scribe_|captions|transcription|danger)')`, [agencyId, userId, new Date(now().getTime() - 60_000), now()]);
  if (n!.mine >= PER_MINUTE.person || n!.all >= PER_MINUTE.agency) throw new HttpError(429, 'too_many', n!.mine >= PER_MINUTE.person ? 'You have sent many requests in the last minute. Wait a minute and try again.' : 'Your agency has sent many requests in the last minute. Wait a minute and try again.');
}

// ---------- Sealed into the audit trail ----------

const FACTS = `jsonb_build_array(r.id, r.agency_id, r.conversation_id, r.user_id, r.role_key, r.kind, r.status, r.outcome, r.model, r.config, extract(epoch from r.knowledge), r.input_tokens, r.output_tokens, r.error, extract(epoch from r.started_at), extract(epoch from r.ended_at), r.members, r.cells, r.sources, r.record_type, r.record_id, r.draft_type, r.draft_id, r.restricted)::text`;
async function sumOf(agencyId: string, seal: string): Promise<{ n: number; sum: string }> {
  const rows = await query<{ facts: string }>(`select ${FACTS} as facts from assistant_run r where r.agency_id = $1 and r.seal = $2 order by r.id`, [agencyId, seal]); const h = createHash('sha256'); for (const r of rows) h.update(`${r.facts}\n`); return { n: rows.length, sum: h.digest('hex') };
}
/** Each night, before the audit trail itself is recomputed: closes what a stopped server left open, puts one seal on the new entries, and looks whether the older ones still give their sums. */
export async function checkAiLog(agencyId: string): Promise<{ intact: boolean; entries: number; broken: string | null }> {
  return inAgency(agencyId, async () => {
    await query(`update assistant_run set status = 'failed', outcome = 'failed', error = 'The server stopped before this ended.', ended_at = $2 where agency_id = $1 and ended_at is null and started_at < $2::timestamptz - interval '1 day'`, [agencyId, now()]);
    const seal = randomUUID(); const fresh = await query(`update assistant_run set seal = $2 where agency_id = $1 and seal is null and ended_at is not null returning id`, [agencyId, seal]);
    if (fresh.length) { const s = await sumOf(agencyId, seal); await audit({ agencyId, userId: null, userName: 'System', action: 'assistant', object: 'assistant_run', recordId: seal, summary: 'AI activity log sealed', changes: { entries: { from: null, to: s.n }, sum: { from: null, to: s.sum } } }); }
    let entries = 0;
    for (const a of await query<{ seal: string; n: number; sum: string }>(`select record_id as seal, (changes->'entries'->>'to')::int as n, changes->'sum'->>'to' as sum from audit_log where agency_id = $1 and object = 'assistant_run' and action = 'assistant' and user_id is null order by id`, [agencyId])) {
      const s = await sumOf(agencyId, a.seal); entries += s.n; if (s.n !== a.n || s.sum !== a.sum) return { intact: false, entries, broken: s.n < a.n ? 'missing' : 'changed' };
    }
    return { intact: true, entries, broken: null };
  });
}
