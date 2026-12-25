// Drafts prepared before anyone asks (Admin › Assistant decides which kinds). A draft is made only when there is new material, once per piece of
// material, with the access of the person it is for, and it is kept apart from the record until that person accepts it. Precedent: Epic's drafted
// replies and Salesforce's suggested next steps, where the work starts from the draft and the sources stand beside it.
import { moduleOn } from '../platform-console/holdings.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { conflict, notFound, ifMissing } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { assistantProblem } from '../assistant/settings.js';
import { ctxForUser } from '../reports/store.js';
import { memberPaused, pausedMembers, readAbout } from './gate.js';
import { closedToAi, readerOf } from './generate.js';
import { forDraft } from './log.js';
import { tellBudget } from '../assistant/settings.js';
import { switchedOff } from '../platform-console/switches.js';
import { aiSettings, DRAFT_KINDS, type DraftKind } from './settings.js';

registerDdl(
  `create table if not exists ai_draft (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, kind text not null, material text not null, owner_id text not null, member_id uuid, record_type text not null, record_id text not null,
     status text not null, title text, made_from text, content jsonb, tries int not null default 0, created_at timestamptz not null, made_at timestamptz, decided_at timestamptz, decided_by text, decided_by_name text, result jsonb)`,
  `create unique index if not exists ai_draft_material on ai_draft (agency_id, kind, material)`,
  `create index if not exists ai_draft_owner on ai_draft (agency_id, owner_id, status)`,
  `create index if not exists ai_draft_record on ai_draft (agency_id, record_type, record_id)`,
);

/** Something new that a draft could be made from. `material` names it, so the same material is never used twice. */
export interface Found { material: string; owner_id: string; member_id: string | null; record_type: string; record_id: string }
export interface Made { title: string; made_from: string; content: Record<string, unknown> }
export interface Draft extends Found { id: string; agency_id: string; kind: DraftKind; status: string; title: string; made_from: string; content: Record<string, any>; made_at: Date; result: Record<string, unknown> | null }
interface Kind { find: (agency: AgencyRow) => Promise<Found[]>; /** Null when the material holds nothing to suggest. */ make: (reader: Ctx, f: Found) => Promise<Made | null>; /** Whether a waiting draft still fits the record. */ still?: (d: Draft) => Promise<boolean> }
const kinds = new Map<DraftKind, Kind>(); export const draftKind = (key: DraftKind, k: Kind): void => { kinds.set(key, k); };

const PER_RUN = 8; const PER_DAY = 400; const TRIES = 3; /** So that one busy kind never keeps the others waiting. */ const PER_KIND = 2;
/** Reading matter that stands on one page only: it is no work, so Home does not list it, and nobody but its reader gets it. */
export const ON_ITS_PAGE: DraftKind[] = ['since'];
/** One round for one agency. Returns how many drafts are new. */
export async function prepareDrafts(agency: AgencyRow, only?: DraftKind[]): Promise<number> {
  if (await switchedOff('ai', agency.id, 'drafts')) return 0;
  const on = aiSettings(agency).drafts; let made = 0; let left = PER_RUN;
  // A draft nobody approved is deleted after the set days, 14 unless the agency chose otherwise (TELE-221). Its row stays, without the text, so that it is not written again.
  const { visitSettings } = await import('../visits/settings.js');
  await query(`update ai_draft set status = 'expired', content = null, title = null where agency_id = $1 and status = 'ready' and made_at < $2::timestamptz - make_interval(days => $3)`, [agency.id, now(), visitSettings(agency).capture.draftDays]);
  const [today] = await query<{ n: number }>(`select count(*)::int as n from ai_draft where agency_id = $1 and created_at > $2::timestamptz - interval '1 day'`, [agency.id, now()]); if ((today?.n ?? 0) >= PER_DAY) return 0;
  for (const [key, kind] of kinds) {
    if (!on[key] || (only && !only.includes(key))) continue; let mine = 0;
    for (const f of await closedToAi(() => kind.find(agency)).catch((e) => { console.error('AI drafts:', key, e); return [] as Found[]; })) {
      if (left <= 0) return made; if (!only && mine >= PER_KIND) break; const ctx = await ctxForUser(agency.id, f.owner_id); if (!ctx || (await assistantProblem(ctx, 'drafts')) || (await memberPaused(agency.id, f.member_id, 'drafts'))) continue;
      const [row] = await query<Draft & { tries: number }>(`insert into ai_draft (agency_id, kind, material, owner_id, member_id, record_type, record_id, status, tries, created_at) values ($1,$2,$3,$4,$5,$6,$7,'making',1,$8) on conflict (agency_id, kind, material) do update set status = 'making', tries = ai_draft.tries + 1 where (ai_draft.status = 'failed' or (ai_draft.status = 'making' and ai_draft.created_at < $8::timestamptz - interval '20 minutes')) and ai_draft.tries < ${TRIES} returning *`, [agency.id, key, f.material, f.owner_id, f.member_id, f.record_type, f.record_id, now()]); if (!row) continue;
      left -= 1; mine += 1;
      try {
        const m = await forDraft('ai_draft', row.id, () => closedToAi(() => { readAbout(f.member_id); return kind.make(readerOf(ctx), f); })); if (!m) { await query(`update ai_draft set status = 'nothing', made_at = $2 where id = $1`, [row.id, now()]); continue; }
        await query(`update ai_draft set status = 'replaced', decided_at = $5 where agency_id = $1 and kind = $2 and record_type = $3 and record_id = $4 and status = 'ready'`, [agency.id, key, f.record_type, f.record_id, now()]);
        await query(`update ai_draft set status = 'ready', title = $2, made_from = $3, content = $4, made_at = $5 where id = $1`, [row.id, m.title, m.made_from, JSON.stringify(m.content), now()]); made += 1;
      } catch (e) { await query(`update ai_draft set status = 'failed' where id = $1`, [row.id]); console.error('AI drafts:', key, e); }
    }
  }
  return made;
}
/** Every agency that has the assistant and at least one kind of draft on. */
export async function prepareDraftsEverywhere(): Promise<void> { for (const a of await query<AgencyRow>(`select * from agency where ${moduleOn('id', 'assistant')}`)) await inAgency(a.id, async () => { await tellBudget(a).catch((e) => console.error('AI budget:', e)); await prepareDrafts(a).catch((e) => console.error('AI drafts for an agency:', e)); }); }

/** A draft this person may decide: their own, still waiting, and about a record they can open. */
export async function draftFor(ctx: Ctx, id: string, kind?: DraftKind): Promise<Draft> {
  const [d] = await query<Draft>(`select * from ai_draft where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!d || (kind && d.kind !== kind)) throw notFound('Draft'); if (d.member_id) await getRecord(ctx, 'member', d.member_id); if (d.owner_id !== ctx.user.id && !ctx.can('notes.cosign')) throw notFound('Draft');
  if (d.status !== 'ready') throw conflict(d.status === 'replaced' ? 'Replaced by a newer draft.' : d.status === 'expired' ? 'This draft was not decided in time and was deleted.' : 'This draft was already used or dismissed.'); return d;
}
export async function settle(ctx: Ctx, d: Draft, status: 'accepted' | 'dismissed', result: Record<string, unknown> | null = null): Promise<void> {
  const ok = await query(`update ai_draft set status = $2, decided_at = $3, decided_by = $4, decided_by_name = $5, result = $6 where id = $1 and status = 'ready' returning id`, [d.id, status, now(), ctx.user.id, ctx.user.name, result ? JSON.stringify(result) : null]); if (!ok.length) throw conflict('This draft was already used or dismissed.');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'assistant', object: d.record_type, recordId: d.record_id, summary: `${status === 'accepted' ? 'Accepted' : 'Dismissed'} an AI draft: ${d.title}`, ip: ctx.ip, userAgent: ctx.userAgent });
}

const shown = (d: Draft, member: string | null) => ({ id: d.id, kind: d.kind, title: d.title, member_id: d.member_id, member, record_type: d.record_type, record_id: d.record_id, made_from: d.made_from, made_at: d.made_at, content: d.content });
defineAction({
  name: 'list_ai_drafts', title: 'List drafts to review', effect: 'read', permission: [], description: 'Drafts the AI prepared that wait for this person, or for one record.',
  input: z.object({ record_type: z.string().max(60).nullish().describe('Only drafts for this kind of record.'), record_id: z.string().max(80).nullish().describe('Only drafts for this record.') }),
  run: async (ctx, i) => {
    if ((await assistantProblem(ctx)) || (await switchedOff('ai', ctx.agency.id, 'drafts'))) return { drafts: [] }; const on = aiSettings(ctx.agency).drafts; const out = [];
    const rows = await query<Draft>(`select * from ai_draft where agency_id = $1 and status = 'ready' and ${i.record_id ? `record_type = $3 and record_id = $4 and (owner_id = $2 or $5)` : `owner_id = $2`} order by made_at desc limit 60`, i.record_id ? [ctx.agency.id, ctx.user.id, i.record_type ?? '', i.record_id, ctx.can('notes.cosign')] : [ctx.agency.id, ctx.user.id]);
    const paused = await pausedMembers(ctx.agency.id, rows.flatMap((d) => d.member_id ?? []), 'drafts');
    for (const d of rows) {
      if (d.member_id && paused.has(d.member_id)) continue;
      // A draft is work: whoever cannot change that kind of record has nothing to do with it.
      if (getObject(d.record_type) && !ctx.can(`${d.record_type}.edit`)) continue;
      if (!on[d.kind] || (ON_ITS_PAGE.includes(d.kind) && (!i.record_id || d.owner_id !== ctx.user.id))) continue; if (kinds.get(d.kind)?.still && !(await kinds.get(d.kind)!.still!(d))) { await query(`update ai_draft set status = 'replaced', decided_at = $2 where id = $1 and status = 'ready'`, [d.id, now()]); continue; }
      let member: string | null = null; if (d.member_id) { const m = await getRecord(ctx, 'member', d.member_id).catch(ifMissing(null)); if (!m) continue; member = `${String(m.last_name)}, ${String(m.preferred_name || m.first_name)}`; } out.push(shown(d, member));
    }
    return { drafts: out };
  },
});
defineAction({
  name: 'dismiss_ai_draft', title: 'Dismiss an AI draft', effect: 'change', permission: [], description: 'Takes an AI draft off the list. Nothing in the record changes.', input: z.object({ reason: z.string().trim().max(300).optional().describe('Why the draft was rejected, when the person says.'), id: z.uuid().describe('The draft.') }),
  run: async (ctx, i) => { await settle(ctx, await draftFor(ctx, i.id), 'dismissed', i.reason ? { reason: i.reason } : null); return { ok: true }; },
});
export { DRAFT_KINDS };
