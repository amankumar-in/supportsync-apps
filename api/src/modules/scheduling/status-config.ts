// How an agency shapes appointment statuses: its own names and colors for the fixed ones, statuses of its own that stand on
// a fixed one, and fewer ways into a step than the product allows. The fixed values themselves drive steps, reports and
// billing, so they are never added, removed or skipped here.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { getPicklist } from '../../platform/registry.js';
import type { AgencyStatus } from './access.js';
import { STATUS_FLOW } from './actions.js';

const slug = (label: string) => label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'status';

/** New names or colors for the fixed statuses, used on every screen. Send only the ones that differ. */
export async function renameStatuses(ctx: Ctx, labels: Array<{ value: string; label: string; color?: string | null }>): Promise<void> {
  const base = getPicklist('appointment_status')!.options;
  for (const l of labels) if (!base.some((o) => o.value === l.value)) throw badRequest('Choose a status from the list.');
  const options = base.map((o) => { const own = labels.find((l) => l.value === o.value); return own ? { ...o, label: own.label, ...(own.color ? { color: own.color } : {}) } : o; });
  if (new Set(options.map((o) => o.label.trim().toLowerCase())).size !== options.length) throw badRequest('Two statuses cannot have the same name.');
  await query(`insert into picklist_override (agency_id, key, options, updated_at) values ($1, 'appointment_status', $2, $3) on conflict (agency_id, key) do update set options = excluded.options, updated_at = excluded.updated_at`, [ctx.agency.id, JSON.stringify(options), now()]);
}

/** Keys are made once and kept, so appointments that carry a status keep it after a rename. A status that was used is switched off, not removed. */
export function keyedStatuses(next: Array<Omit<AgencyStatus, 'key'> & { key?: string }>, before: AgencyStatus[]): AgencyStatus[] {
  const out: AgencyStatus[] = [];
  for (const s of next) {
    let key = s.key && before.some((b) => b.key === s.key) ? s.key : slug(s.label);
    for (let n = 2; out.some((o) => o.key === key) || (!s.key && before.some((b) => b.key === key)); n++) key = `${slug(s.label)}_${n}`;
    if (out.some((o) => o.active && s.active && o.label.toLowerCase() === s.label.toLowerCase())) throw badRequest(`"${s.label}" is listed twice.`);
    out.push({ key, label: s.label, color: s.color, base: s.base, active: s.active });
  }
  for (const b of before) if (!out.some((o) => o.key === b.key)) out.push({ ...b, active: false });
  return out;
}

export function checkedRules(rules: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [action, from] of Object.entries(rules)) {
    const all = STATUS_FLOW[action];
    if (!all || from.some((s) => !all.includes(s))) throw badRequest('That step cannot start from that status.');
    if (!from.length) throw badRequest('Each step needs at least one status it can start from.');
    if (from.length < all.length) out[action] = all.filter((s) => from.includes(s));
  }
  return out;
}
