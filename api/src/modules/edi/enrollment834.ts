// X12 834 Benefit Enrollment and Maintenance (005010X220A1), read alongside the DHCS Member Information File: a plan
// that sends 834s gives the same facts (who is enrolled with which coverage, from when to when, and where to reach
// them). Each member is matched on the Medi-Cal ID (or subscriber ID); a new member is created, a known one updated,
// and the coverage opened, changed or ended. Nothing is merged on a name alone.
import { matchKey } from '../../db/tags.js';
import { count } from '../../lib/words.js';
import { createHash } from 'node:crypto';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { createRecord, updateRecord } from '../../platform/engine.js';
import { parseX12, x12Incomplete, type Segment } from '../billing/x12.js';

const d8 = (v: string | undefined) => (v && /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null);
const MAINTENANCE: Record<string, string> = { '001': 'change', '021': 'add', '024': 'cancel or end', '025': 'reinstate', '030': 'audit' };

export interface Member834 {
  action: string; maintenance: string; subscriberId: string | null; cin: string | null; lastName: string; firstName: string; middleName: string | null;
  dob: string | null; sex: string | null; phone: string | null; street: string | null; city: string | null; state: string | null; zip: string | null; language: string | null;
  coverageStart: string | null; coverageEnd: string | null; planCode: string | null;
}

/** Reads every member loop (INS) in an 834. */
export function read834(text: string): { members: Member834[]; sponsor: string | null; payer: string | null } {
  const parsed = parseX12(text);
  const set = parsed.sets.find((s) => s.id === '834');
  if (!set) throw badRequest('This file is not an 834 enrollment file.');
  const members: Member834[] = [];
  let sponsor: string | null = null; let payer: string | null = null;
  let current: Member834 | null = null;
  const flush = () => { if (current) members.push(current); current = null; };
  for (const s of set.segments as Segment[]) {
    const e = s.el;
    if (s.id === 'N1' && e[1] === 'P5') sponsor = e[2] ?? null;
    if (s.id === 'N1' && e[1] === 'IN') payer = e[2] ?? null;
    if (s.id === 'INS') {
      flush();
      current = { action: MAINTENANCE[e[3] ?? ''] ?? e[3] ?? 'change', maintenance: e[3] ?? '', subscriberId: null, cin: null, lastName: '', firstName: '', middleName: null, dob: null, sex: null, phone: null, street: null, city: null, state: null, zip: null, language: null, coverageStart: null, coverageEnd: null, planCode: null };
      continue;
    }
    if (!current) continue;
    const m: Member834 = current;
    if (s.id === 'REF' && e[1] === '0F') m.subscriberId = e[2] ?? null;
    if (s.id === 'REF' && (e[1] === '23' || e[1] === 'F6')) m.cin = (e[2] ?? '').toUpperCase() || m.cin;
    if (s.id === 'NM1' && e[1] === 'IL') { m.lastName = e[3] ?? ''; m.firstName = e[4] ?? ''; m.middleName = e[5] || null; if (e[8] === 'MI' || e[8] === '34') m.cin = m.cin ?? (e[9] ?? '').toUpperCase() ?? null; }
    if (s.id === 'PER') for (let i = 3; i < e.length; i += 2) if (['TE', 'HP', 'CP'].includes(e[i] ?? '') && !m.phone) m.phone = (e[i + 1] ?? '').replace(/\D/g, '').slice(-10) || null;
    if (s.id === 'N3' && !m.street) m.street = [e[1], e[2]].filter(Boolean).join(' ') || null;
    if (s.id === 'N4' && !m.city) { m.city = e[1] ?? null; m.state = e[2] ?? null; m.zip = (e[3] ?? '').slice(0, 5) || null; }
    if (s.id === 'DMG' && e[1] === 'D8') { m.dob = d8(e[2]); m.sex = ['F', 'M'].includes(e[3] ?? '') ? e[3]! : 'U'; }
    if (s.id === 'LUI' && !m.language) m.language = (e[2] ?? e[3] ?? '').toLowerCase() || null;
    if (s.id === 'HD') m.planCode = e[4] ?? e[3] ?? m.planCode;
    if (s.id === 'DTP' && ['348', '356'].includes(e[1] ?? '')) m.coverageStart = d8(e[3]) ?? m.coverageStart;
    if (s.id === 'DTP' && ['349', '357'].includes(e[1] ?? '')) m.coverageEnd = d8(e[3]) ?? m.coverageEnd;
  }
  flush();
  return { members, sponsor, payer };
}

/** Applies an 834 for one payer: members created or updated, coverage opened, changed or ended. */
export async function import834(ctx: Ctx, payerId: string, text: string, fileName: string | null = null): Promise<{ summary: string; created: number; updated: number; ended: number; review: Array<{ name: string; reason: string }> }> {
  const cut = x12Incomplete(text); if (cut) throw badRequest(cut);
  const { members } = read834(text);
  const sha = createHash('sha256').update(text).digest('hex');
  let created = 0; let updated = 0; let ended = 0;
  const review: Array<{ name: string; reason: string }> = [];
  for (const m of members) {
    const name = `${m.firstName} ${m.lastName}`.trim();
    const id = m.cin ?? m.subscriberId;
    if (!id) { review.push({ name, reason: 'No Medi-Cal ID or subscriber ID: a person must match this member.' }); continue; }
    const [found] = await query<{ id: string }>(`select id from o_member where agency_id = $1 and deleted_at is null and (cin__match = $2 or plan_member_id__match = $3) limit 2`, [ctx.agency.id, matchKey(ctx.agency.id, 'cin', id), matchKey(ctx.agency.id, 'plan_member_id', m.subscriberId ?? id)]);
    const reason = `From the plan’s enrollment file${fileName ? ` ${fileName}` : ''} (834, ${m.action})`;
    const facts = { first_name: m.firstName || undefined, last_name: m.lastName || undefined, middle_name: m.middleName ?? undefined, date_of_birth: m.dob ?? undefined, sex_at_birth: m.sex ?? undefined, phone: m.phone ?? undefined, street: m.street ?? undefined, city: m.city ?? undefined, state: m.state ?? undefined, zip: m.zip ?? undefined, cin: m.cin ?? undefined, plan_member_id: m.subscriberId ?? undefined };
    const clean = Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== undefined && v !== ''));
    let memberId: string;
    if (found) { await updateRecord(ctx, 'member', found.id, clean, { system: true, reason }); memberId = found.id; updated++; }
    else {
      if (m.maintenance === '024') { review.push({ name, reason: 'Plan reported termination; no matching coverage. No record created.' }); continue; }
      const made = await createRecord(ctx, 'member', { ...clean, status: 'prospect' }, { system: true, reason }); memberId = made.id; created++;
    }
    const [coverage] = await query<{ id: string }>(`select id from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null order by effective_date desc nulls last limit 1`, [ctx.agency.id, memberId, payerId]);
    const cov = { effective_date: m.coverageStart ?? undefined, end_date: m.coverageEnd ?? (m.maintenance === '024' ? m.coverageStart ?? undefined : undefined), member_number_text: m.subscriberId ?? m.cin ?? undefined, plan_name: m.planCode ?? undefined };
    const covClean = Object.fromEntries(Object.entries(cov).filter(([, v]) => v !== undefined));
    if (coverage) await updateRecord(ctx, 'coverage', coverage.id, covClean, { system: true, reason });
    else await createRecord(ctx, 'coverage', { member_id: memberId, payer_id: payerId, rank: 1, ...covClean }, { system: true, reason });
    if (m.maintenance === '024') ended++;
  }
  await query(`insert into edi_transfer (agency_id, payer_id, transaction, direction, route, file_name, sha256, ok, message, at) values ($1,$2,'834','in','import',$3,$4,true,$5,now())`,
    [ctx.agency.id, payerId, fileName, sha, `${count(members.length, 'member')}: ${created} new, ${updated} updated, ${ended} ended, ${review.length} to review`]);
  return { summary: `${count(members.length, 'member')}: ${created} new, ${updated} updated, ${ended} ended, ${review.length} to review.`, created, updated, ended, review };
}
