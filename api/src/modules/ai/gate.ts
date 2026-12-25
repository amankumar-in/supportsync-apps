// Which AI features are off, for everyone, for one agency, or for one health plan and program (TELE-252). Every call to a model asks here first:
// the chat, the buttons, the drafts, the notes of a session, transcripts and captions. Precedent: LaunchDarkly's kill switch by targeting.
import { AsyncLocalStorage } from 'node:async_hooks';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { HttpError } from '../../lib/errors.js';
import { PROGRAMS } from '../platform-console/registry.js';
import { planOfPayer } from '../platform-console/send-gate.js';
import { cellSwitches, switchedOff, type AiFeature } from '../platform-console/switches.js';

export type { AiFeature };
/** The feature a call is counted under and switched off with, from the kind it is logged as. */
export const featureOf = (kind: string): AiFeature => (kind === 'assistant' ? 'assistant' : kind === 'captions' ? 'captions' : kind === 'danger' ? 'danger' : kind === 'transcription' ? 'transcripts' : kind.startsWith('draft_') ? 'drafts' : kind.startsWith('scribe_') || kind === 'session_brief' ? 'notes' : 'writing');

const stop = (message: string) => new HttpError(503, 'switched_off', message);
export async function assertAiOn(agencyId: string, feature: AiFeature): Promise<void> { const off = await switchedOff('ai', agencyId, feature); if (off) throw stop(off.message); }

/** Members for whom this feature is paused, because an open case of theirs belongs to a plan and program that is switched off. A restricted case counts too; the words never say which case it was. */
export async function pausedMembers(agencyId: string, members: string[], feature: AiFeature): Promise<Map<string, string>> {
  const out = new Map<string, string>(); const cells = await cellSwitches('ai', agencyId, feature); if (!cells.length || !members.length) return out;
  const cases = await openTags('ai check', () => query<{ member_id: string; payer_id: string | null; type: string | null }>(`select distinct e.member_id::text, e.payer_id::text, p.type from o_episode e left join o_program p on p.id = e.program_id and p.agency_id = e.agency_id where e.agency_id = $1 and e.member_id::text = any($2::text[]) and e.deleted_at is null and coalesce(e.stage, '') <> 'closed'`, [agencyId, [...new Set(members)]]));
  const [agency] = await query<{ id: string; settings: Record<string, unknown>; timezone: string }>(`select * from agency where id = $1`, [agencyId]); if (!agency) return out; const plans = new Map<string, string | null>();
  for (const c of cases) {
    if (!c.payer_id || out.has(c.member_id)) continue; if (!plans.has(c.payer_id)) plans.set(c.payer_id, await planOfPayer(agency, c.payer_id));
    const hit = cells.find((s) => s.plan_id === plans.get(c.payer_id!) && PROGRAMS.some((p) => p.key === s.program && p.recordType === c.type)); if (hit) out.set(c.member_id, hit.message);
  }
  return out;
}
export async function memberPaused(agencyId: string, memberId: string | null | undefined, feature: AiFeature): Promise<string | null> { return memberId ? (await pausedMembers(agencyId, [memberId], feature)).get(memberId) ?? null : null; }
/** The same for whoever a video, phone or in-person session is with. */
export async function visitPaused(agencyId: string, visitId: string, feature: AiFeature): Promise<string | null> {
  const off = await switchedOff('ai', agencyId, feature); if (off) return off.message; if (!(await cellSwitches('ai', agencyId, feature)).length) return null;
  const [v] = await query<{ member_id: string | null }>(`select member_id::text from video_visit where id = $1 and agency_id = $2`, [visitId, agencyId]); return memberPaused(agencyId, v?.member_id, feature);
}

// ---------- Whom an AI text is about ----------

const about = new AsyncLocalStorage<Set<string>>();
/** Keeps the members whose records are read while an AI text is prepared, so that the call itself can ask about each of them. */
export const noting = <T>(run: () => T): T => about.run(new Set(), run);
export const readAbout = (...ids: unknown[]): void => { const at = about.getStore(); if (at) for (const id of ids) if (typeof id === 'string' && id) at.add(id); };
/** Whose records this AI text was made from, for the log. */
export const membersRead = (): string[] => [...(about.getStore() ?? [])];
export async function assertMembersOn(agencyId: string, feature: AiFeature): Promise<void> { const ids = [...(about.getStore() ?? [])]; const [first] = (await pausedMembers(agencyId, ids, feature)).values(); if (first) throw stop(first); }

// ---------- What the assistant read ----------

const memberIn = (row: Record<string, unknown>): string | null => (typeof row.member_id === 'string' ? row.member_id : null);
function membersIn(value: unknown, found = new Set<string>(), depth = 0): Set<string> { if (!value || typeof value !== 'object' || depth > 8) return found; if (Array.isArray(value)) { for (const x of value) membersIn(x, found, depth + 1); return found; } const row = value as Record<string, unknown>; const id = memberIn(row); if (id) found.add(id); for (const x of Object.values(row)) membersIn(x, found, depth + 1); return found; }
/** An answer without what belongs to a member whose plan and program is switched off for the assistant. `self` are the members of the address or of a list of members. */
export async function withoutPaused(agencyId: string, value: unknown, self: (row: Record<string, unknown>) => string | null): Promise<{ value: unknown; left: number; message: string | null }> {
  if (!(await cellSwitches('ai', agencyId, 'assistant')).length) return { value, left: 0, message: null };
  const ids = membersIn(value); const each = (v: unknown, depth: number): void => { if (!v || typeof v !== 'object' || depth > 8) return; if (Array.isArray(v)) { for (const x of v) each(x, depth + 1); return; } const id = self(v as Record<string, unknown>); if (id) ids.add(id); for (const x of Object.values(v)) each(x, depth + 1); }; each(value, 0);
  const off = await pausedMembers(agencyId, [...ids], 'assistant'); if (!off.size) return { value, left: 0, message: null }; let left = 0; const GONE = Symbol('gone');
  const clean = (v: unknown, depth: number): unknown => {
    if (!v || typeof v !== 'object' || depth > 8) return v; if (Array.isArray(v)) return v.map((x) => clean(x, depth + 1)).filter((x) => x !== GONE);
    const row = v as Record<string, unknown>; if ([memberIn(row), self(row)].some((id) => id && off.has(id))) { left += 1; return GONE; }
    return Object.fromEntries(Object.entries(row).map(([k, x]) => [k, clean(x, depth + 1)]).filter(([, x]) => x !== GONE));
  };
  const kept = clean(value, 0); return { value: kept === GONE ? null : kept, left, message: left ? [...off.values()][0]! : null };
}
