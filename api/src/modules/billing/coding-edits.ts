// National correct-coding edits: pairs of codes that are not billed together, and the most units of a code in one day (Medicaid
// NCCI, published by CMS each quarter). CMS says a managed care plan may use them but need not, so each payer says whether it does;
// until somebody confirms it the finding only warns. The published files are loaded with src/scripts/load-coding-edits.ts and are shared.
import { query } from '../../db/client.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists coding_edit_pair (code1 text not null, code2 text not null, effective_on date not null, deleted_on date, modifier_ok boolean not null, edition text not null, primary key (code1, code2, effective_on))`,
  `create index if not exists coding_edit_pair_second on coding_edit_pair (code2)`,
  `create table if not exists coding_unit_limit (code text not null, units integer not null, effective_on date not null, ended_on date, edition text not null, primary key (code, effective_on))`,
);
export interface Pair { code1: string; code2: string; effective_on: string; deleted_on: string | null; modifier_ok: boolean }
export interface UnitLimit { code: string; units: number }

const day = (v: string): string | null => { const t = v.trim(); let m = /^(\d{4})(\d{2})(\d{2})$/.exec(t); if (m) return `${m[1]}-${m[2]}-${m[3]}`; m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t); return m ? `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null; };
const CODE = /^[A-Z0-9]\d{3}[A-Z0-9]$/;
const cellsOf = (line: string) => line.split(line.includes('\t') ? '\t' : ',').map((c) => c.trim().replace(/^"|"$/g, ''));
/** Rows of a pair file: column 1 code, column 2 code, a column kept for history, start, end ("*" for none), modifier indicator (0 not allowed, 1 allowed, 9 deleted). Headings are skipped. */
export function readPairs(text: string): Pair[] {
  const out: Pair[] = []; for (const line of text.split(/\r?\n/)) { const c = cellsOf(line); if (!CODE.test(c[0] ?? '') || !CODE.test(c[1] ?? '')) continue; const from = day(c[3] ?? ''); if (!from || !/^[019]$/.test(c[5] ?? '') || c[5] === '9') continue; out.push({ code1: c[0]!, code2: c[1]!, effective_on: from, deleted_on: day(c[4] ?? ''), modifier_ok: c[5] === '1' }); } return out;
}
/** Rows of a unit limit file: code, most units in a day. */
export function readUnitLimits(text: string): UnitLimit[] { return text.split(/\r?\n/).flatMap((line) => { const c = cellsOf(line); return CODE.test(c[0] ?? '') && /^\d+$/.test(c[1] ?? '') ? [{ code: c[0]!, units: Number(c[1]) }] : []; }); }

/** Modifiers that say two services of one day were separate (NCCI-associated modifiers for distinct services). */
const SEPARATE = ['59', 'XE', 'XP', 'XS', 'XU', '25', '91', 'LT', 'RT'];
export interface CodingFacts { loaded: boolean; use: 'applies' | 'not_used' | 'not_confirmed'; pairs: Array<{ with: string; charge: string; modifier_ok: boolean }>; limit: number | null; dayUnits: number }
export type CodingUse = CodingFacts['use'];

/** What the edits say about one charge, beside the member's other charges of the day by the same staff member. */
export async function codingFacts(l: { id: string; agencyId: string; memberId: string; staffId: string | null; date: string; code: string | null; modifiers: string[]; units: number }, use: CodingUse): Promise<CodingFacts> {
  const none: CodingFacts = { loaded: false, use, pairs: [], limit: null, dayUnits: l.units }; if (use === 'not_used' || !l.code) return none;
  const [any] = await query<{ yes: boolean }>(`select exists (select 1 from coding_edit_pair) or exists (select 1 from coding_unit_limit) or exists (select 1 from coding_release where agency_id = $1) as yes`, [l.agencyId]); if (!any?.yes) return none;
  const others = await query<{ number: string; code: string; units: number; mods: string[] }>(
    `select number, service_code as code, units::float as units, array_remove(array[modifier_1, modifier_2, modifier_3, modifier_4], null) as mods from o_service_line where agency_id = $1 and member_id = $2 and service_date = $3::date and id <> $4 and deleted_at is null and voided_at is null and service_code is not null
       and status not in ('non_billable', 'encounter_only', 'written_off') and rendering_user_id is not distinct from $5`, [l.agencyId, l.memberId, l.date, l.id, l.staffId]);
  const apart = (m: string[]) => m.some((x) => SEPARATE.includes(x)); const codes = [...new Set(others.map((o) => o.code))];
  const pairs = codes.length ? await query<{ code1: string; code2: string; modifier_ok: boolean }>(
    `select distinct on (code1, code2) code1, code2, modifier_ok from (select code1, code2, modifier_ok, effective_on, deleted_on, false as own from coding_edit_pair union all select code1, code2, modifier_ok, effective_on, deleted_on, true from coding_edit_own where agency_id = $4) p where effective_on <= $3::date and (deleted_on is null or deleted_on >= $3::date) and ((code1 = $1 and code2 = any($2::text[])) or (code2 = $1 and code1 = any($2::text[]))) order by code1, code2, own desc, effective_on desc`, [l.code, codes, l.date, l.agencyId]) : [];
  const [limit] = await query<{ units: number }>(`select units from (select code, units, effective_on, ended_on, false as own from coding_unit_limit union all select code, units, effective_on, ended_on, true from coding_limit_own where agency_id = $3) p where code = $1 and effective_on <= $2::date and (ended_on is null or ended_on >= $2::date) order by own desc, effective_on desc limit 1`, [l.code, l.date, l.agencyId]);
  return {
    loaded: true, use, limit: limit?.units ?? null, dayUnits: l.units + others.filter((o) => o.code === l.code).reduce((n, o) => n + o.units, 0),
    pairs: pairs.flatMap((p) => { const other = p.code1 === l.code ? p.code2 : p.code1; const o = others.find((x) => x.code === other)!; return p.modifier_ok && (apart(l.modifiers) || apart(o.mods)) ? [] : [{ with: other, charge: o.number, modifier_ok: p.modifier_ok }]; }),
  };
}
