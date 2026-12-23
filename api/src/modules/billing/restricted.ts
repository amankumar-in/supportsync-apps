// A diagnosis from a restricted record on a charge or claim: the file to the payer carries it, but a person without access to
// restricted records reads dots in its place (BILL-102). Every answer that holds a charge or a claim passes here on its way out.
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { registerDdl } from '../../platform/ddl.js';
import { approvedTags } from '../../platform/sensitive.js';

export const DOTS = '•••••';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ABOUT = /\/api\/(billing|actions|o\/(service_line|claim|claim_submission))\b/;

/** Where an answer names a charge or a claim. Every one is asked about, not only rows with a diagnosis field: a list of rejections or a superbill shows the code in a column of another name. */
const NAMES = ['id', 'claim_id', 'line_id', 'service_line_id', 'charge_id'];
/** Ids of the charges and claims in an answer, and the restricted codes it already names. */
function gather(value: unknown, ids: Set<string>, codes: Set<string>, depth = 0): void {
  if (!value || typeof value !== 'object' || value instanceof Date || depth > 10) return;
  if (Array.isArray(value)) { for (const v of value) gather(v, ids, codes, depth + 1); return; }
  const row = value as Record<string, unknown>;
  if (Array.isArray(row.restricted_diagnoses)) for (const c of row.restricted_diagnoses) codes.add(String(c));
  for (const k of NAMES) { const v = row[k]; if (typeof v === 'string' && UUID.test(v)) ids.add(v); }
  for (const v of Object.values(row)) gather(v, ids, codes, depth + 1);
}
/** Replaces every mention of the codes, with or without the dot, in words too: a finding can name a code. */
export function hideCodes<T>(value: T, codes: string[]): T {
  const words = [...new Set(codes.flatMap((c) => [c, c.replace('.', '')]))].filter((c) => c.length >= 3).sort((a, b) => b.length - a.length).map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return value;
  const find = new RegExp(`(?<![A-Za-z0-9])(${words.join('|')})(?![A-Za-z0-9])`, 'gi');
  const walk = (v: unknown): unknown => typeof v === 'string' ? v.replace(find, DOTS) : !v || typeof v !== 'object' || v instanceof Date ? v : Array.isArray(v) ? v.map(walk) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'restricted_diagnoses' ? [] : walk(x)]));
  return walk(value) as T;
}
/** The sensitive tags of the note or diagnosis behind a charge. Kept apart from the charge, so that no list, export or report of charges shows them. */
registerDdl(`create table if not exists billing_origin (line_id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, tags text[] not null)`);
export async function keepOrigin(agencyId: string, lineId: string, tags: string[]): Promise<void> {
  if (tags.length) await query(`insert into billing_origin (line_id, agency_id, tags) values ($1, $2, $3) on conflict (line_id) do update set tags = excluded.tags`, [lineId, agencyId, tags]); else await query(`delete from billing_origin where line_id = $1 and agency_id = $2`, [lineId, agencyId]);
}
/** Codes this person may not read on these charges, and on the charges of these claims: restricted ones without that access, tagged ones without the approval for every tag. */
async function codesOf(ctx: Ctx, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const found = await query<{ codes: string[]; tags: string[] | null }>(`select l.restricted_diagnoses as codes, o.tags from o_service_line l left join billing_origin o on o.line_id = l.id where l.agency_id = $1 and (l.id = any($2::uuid[]) or l.claim_id = any($2::uuid[])) and cardinality(l.restricted_diagnoses) > 0`, [ctx.agency.id, ids]);
  const may: string[] = found.some((r) => r.tags) ? await approvedTags(ctx) : []; const all = ctx.can('phi.sensitive');
  return [...new Set(found.flatMap((r) => ((r.tags ? r.tags.every((t) => may.includes(t)) : all) ? [] : r.codes)))];
}
/** For a paper: whether these charges name a code this person may not read. A file cannot show dots, so it is not made. */
export const codesHidden = async (ctx: Ctx, ids: string[]): Promise<boolean> => (await codesOf(ctx, ids)).length > 0;
/** True when an answer to this address may hold a charge or claim. */
export const mayHoldCodes = (url: string): boolean => ABOUT.test(url.split('?')[0]!);
/** `who` is asked only when the answer names a charge or claim, so a plain answer costs nothing. */
export async function hideRestricted<T>(who: () => Promise<Ctx>, url: string, payload: T): Promise<T> {
  const ids = new Set<string>(); const codes = new Set<string>(); gather(payload, ids, codes);
  if (/\/history\b/.test(url)) for (const part of url.split(/[/?]/)) if (UUID.test(part)) ids.add(part);
  if (!ids.size && !codes.size) return payload;
  const ctx = await who(); if (ctx.can('phi.sensitive')) codes.clear();
  for (const c of await codesOf(ctx, [...ids])) codes.add(c);
  return codes.size ? hideCodes(payload, [...codes]) : payload;
}
/** A masked value that comes back from a form is no change. */
export const withoutDots = <T extends Record<string, unknown>>(patch: T): T => Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== DOTS)) as T;
