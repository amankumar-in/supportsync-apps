// A diagnosis from a restricted record on a charge or claim: the file to the payer carries it, but a person without access to
// restricted records reads dots in its place (BILL-102). Every answer that holds a charge or a claim passes here on its way out.
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';

export const DOTS = '•••••';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ABOUT = /\/api\/(billing|actions|o\/(service_line|claim|claim_submission))\b/;

/** Ids of charges and claims in an answer whose rows carry diagnosis codes, and the restricted codes it already names. */
function gather(value: unknown, ids: Set<string>, codes: Set<string>, depth = 0): void {
  if (!value || typeof value !== 'object' || value instanceof Date || depth > 10) return;
  if (Array.isArray(value)) { for (const v of value) gather(v, ids, codes, depth + 1); return; }
  const row = value as Record<string, unknown>;
  if (Array.isArray(row.restricted_diagnoses)) for (const c of row.restricted_diagnoses) codes.add(String(c));
  if (('diagnosis_1' in row || 'diagnosis_codes' in row || 'snapshot' in row || 'check_results' in row || 'findings' in row) && typeof row.id === 'string' && UUID.test(row.id)) ids.add(row.id);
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
/** Restricted codes on these charges, and on the charges of these claims. */
async function codesOf(ctx: Ctx, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  return (await query<{ code: string }>(`select distinct unnest(restricted_diagnoses) as code from o_service_line where agency_id = $1 and (id = any($2::uuid[]) or claim_id = any($2::uuid[])) and cardinality(restricted_diagnoses) > 0`, [ctx.agency.id, ids])).map((r) => r.code);
}
/** True when an answer to this address may hold a charge or claim. */
export const mayHoldCodes = (url: string): boolean => ABOUT.test(url.split('?')[0]!);
/** `who` is asked only when the answer names a charge or claim, so a plain answer costs nothing. */
export async function hideRestricted<T>(who: () => Promise<Ctx>, url: string, payload: T): Promise<T> {
  const ids = new Set<string>(); const codes = new Set<string>(); gather(payload, ids, codes);
  if (/\/history\b/.test(url)) for (const part of url.split(/[/?]/)) if (UUID.test(part)) ids.add(part);
  if (!ids.size && !codes.size) return payload;
  const ctx = await who(); if (ctx.can('phi.sensitive')) return payload;
  for (const c of await codesOf(ctx, [...ids])) codes.add(c);
  return codes.size ? hideCodes(payload, [...codes]) : payload;
}
/** A masked value that comes back from a form is no change. */
export const withoutDots = <T extends Record<string, unknown>>(patch: T): T => Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== DOTS)) as T;
