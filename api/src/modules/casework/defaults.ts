// Facts the system already holds are carried forward instead of retyped. Each function fills only fields
// the person left empty, inside the save (record hooks), from the record that already has the answer:
// - coverage: the member's Medi-Cal ID (CIN) as the member ID for a Medi-Cal payer;
// - episode: program, payer and referral from the member's accepted referral that has no episode yet;
// - authorization: member, payer and program from its episode; the episode from the member's only open one;
// - note: episode from the member's only open episode, then program, authorization, procedure code and
//   diagnosis from the episode's current approved authorization.
// Nothing here overrides a value a person entered.
import type { HookContext } from '../../platform/types.js';

type Row = Record<string, unknown>;
const empty = (v: unknown) => v === undefined || v === null || v === '';
const val = (next: Row, existing: Row | null, key: string) => (next[key] !== undefined ? next[key] : existing?.[key]);
const OPEN = ['referral', 'outreach', 'enrolled', 'closing'];

async function onlyOpenEpisode(ctx: HookContext, memberId: string): Promise<Row | null> {
  const rows = await ctx.query<Row>(`select id, program_id, payer_id, referral_id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, 'referral') = any($3::text[]) limit 2`, [ctx.agencyId, memberId, OPEN]);
  return rows.length === 1 ? rows[0]! : null;
}

export async function fillCoverage(ctx: HookContext, next: Row, existing: Row | null) {
  const memberId = val(next, existing, 'member_id'); const payerId = val(next, existing, 'payer_id');
  if (!empty(val(next, existing, 'member_number_text')) || typeof memberId !== 'string' || typeof payerId !== 'string') return;
  const [row] = await ctx.query<{ cin: string | null; type: string | null }>(`select m.cin, p.type from o_member m, o_payer p where m.id = $1 and p.id = $2 and m.agency_id = $3 and p.agency_id = $3`, [memberId, payerId, ctx.agencyId]);
  if (row?.cin && String(row.type ?? '').startsWith('medi_cal')) next.member_number_text = row.cin;
}

export async function fillEpisode(ctx: HookContext, next: Row, existing: Row | null) {
  const memberId = val(next, existing, 'member_id');
  if (typeof memberId !== 'string') return;
  if (!empty(val(next, existing, 'program_id')) && !empty(val(next, existing, 'payer_id')) && !empty(val(next, existing, 'referral_id'))) return;
  const program = val(next, existing, 'program_id');
  const [referral] = await ctx.query<Row>(
    `select id, program_id, payer_id from o_referral where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('converted', 'new', 'in_review', 'waiting', 'waitlisted') and episode_id is null and coalesce(direction, 'in') <> 'out' ${typeof program === 'string' ? 'and program_id = $3' : ''}
      order by (status = 'converted') desc, received_at desc nulls last limit 1`, typeof program === 'string' ? [ctx.agencyId, memberId, program] : [ctx.agencyId, memberId]);
  if (!referral) return;
  if (empty(val(next, existing, 'referral_id'))) next.referral_id = referral.id;
  if (empty(val(next, existing, 'program_id')) && referral.program_id) next.program_id = referral.program_id;
  if (empty(val(next, existing, 'payer_id')) && referral.payer_id) next.payer_id = referral.payer_id;
}

export async function fillAuthorization(ctx: HookContext, next: Row, existing: Row | null) {
  let episodeId = val(next, existing, 'episode_id');
  const memberId = val(next, existing, 'member_id');
  if (typeof episodeId !== 'string' && typeof memberId === 'string') {
    const open = await onlyOpenEpisode(ctx, memberId);
    if (open) { next.episode_id = open.id; episodeId = open.id; }
  }
  if (typeof episodeId !== 'string') return;
  const [episode] = await ctx.query<Row>(`select member_id, payer_id, program_id from o_episode where id = $1 and agency_id = $2`, [episodeId, ctx.agencyId]);
  if (!episode) return;
  for (const key of ['member_id', 'payer_id', 'program_id']) if (empty(val(next, existing, key)) && episode[key]) next[key] = episode[key];
}

export async function fillNote(ctx: HookContext, next: Row, existing: Row | null) {
  let episodeId = val(next, existing, 'episode_id');
  const memberId = val(next, existing, 'member_id');
  if (!existing) { const { restrictCountyNote } = await import('../programs/county-notes.js'); await restrictCountyNote(ctx, next); }
  if (typeof episodeId !== 'string' && typeof memberId === 'string') {
    const open = await onlyOpenEpisode(ctx, memberId);
    if (open) { next.episode_id = open.id; episodeId = open.id; }
  }
  if (typeof episodeId !== 'string') return;
  const [episode] = await ctx.query<Row>(`select program_id from o_episode where id = $1 and agency_id = $2`, [episodeId, ctx.agencyId]);
  if (episode?.program_id && empty(val(next, existing, 'program_id'))) next.program_id = episode.program_id;
  const serviceDate = val(next, existing, 'service_date');
  const [auth] = await ctx.query<Row>(
    // An outreach note may carry the plan's outreach authorization; any other note only a services authorization.
    `select id, service_code, modifiers, diagnosis_code from o_authorization where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('approved', 'partial')
       and (coalesce(type, 'initial') <> 'outreach' or $4::boolean)
       and ($3::date is null or ((start_date is null or start_date <= $3::date) and (end_date is null or end_date >= $3::date))) order by (coalesce(type, 'initial') = 'outreach') asc, start_date desc nulls last limit 1`,
    [ctx.agencyId, episodeId, typeof serviceDate === 'string' ? serviceDate.slice(0, 10) : null, val(next, existing, 'type') === 'outreach']);
  if (!auth) return;
  if (empty(val(next, existing, 'authorization_id'))) next.authorization_id = auth.id;
  if (val(next, existing, 'authorization_id') !== auth.id) return;
  if (empty(val(next, existing, 'service_code')) && auth.service_code) next.service_code = auth.service_code;
  if (empty(val(next, existing, 'modifiers')) && auth.modifiers) next.modifiers = auth.modifiers;
  if (empty(val(next, existing, 'diagnosis_code')) && auth.diagnosis_code) next.diagnosis_code = auth.diagnosis_code;
}
