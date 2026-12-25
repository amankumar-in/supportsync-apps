// Which coverage pays first, and what does not fit. Warnings only: a person decides the order.
export interface CoverageFacts { id: string; name: string; type: string; rank: number | null; from: string | null; to: string | null; active: boolean; advantage?: string | null; /** The day the Medicare Secondary Payer questions were answered. */ msp?: string | null }
export interface CoverageWarning { key: string; message: string; coverage_ids: string[] }

const overlap = (a: CoverageFacts, b: CoverageFacts) => (a.from ?? '0000') <= (b.to ?? '9999') && (b.from ?? '0000') <= (a.to ?? '9999');
const mediCal = (c: CoverageFacts) => c.type.startsWith('medi_cal');
/** Coverage of the same kind cannot be twice in one place of the payer order. */
export const payerKind = (type: string) => (type.startsWith('medi_cal') ? 'medi_cal' : type);
/** Medicare with Medi-Cal is right in any order: the law says which pays first. */
const lawDecides = (a: CoverageFacts, b: CoverageFacts) => (mediCal(a) && b.type.startsWith('medicare')) || (mediCal(b) && a.type.startsWith('medicare'));
export function coverageWarnings(all: CoverageFacts[], today: string): CoverageWarning[] {
  const live = all.filter((c) => c.active); const now = live.filter((c) => (c.from ?? '0000') <= today && (c.to ?? '9999') >= today); const out: CoverageWarning[] = [];
  live.forEach((a, i) => live.slice(i + 1).forEach((b) => { if ((a.rank ?? 1) === (b.rank ?? 1) && overlap(a, b) && !lawDecides(a, b)) out.push({ key: `rank:${a.id}:${b.id}`, message: `${a.name} and ${b.name} have the same payer order for the same dates.${payerKind(a.type) === payerKind(b.type) ? ' End the older one on the day before the newer one begins, or change the order of one.' : ''}`, coverage_ids: [a.id, b.id] }); }));
  // Medi-Cal pays after every other health coverage.
  for (const m of now.filter(mediCal)) for (const o of now.filter((c) => !mediCal(c) && !['grant', 'county', 'self_pay'].includes(c.type))) if ((o.rank ?? 1) > (m.rank ?? 1)) out.push({ key: `last:${m.id}:${o.id}`, message: `Medi-Cal pays last. ${o.name} is listed after ${m.name}.`, coverage_ids: [m.id, o.id] });
  // Medicare before Medi-Cal, and the questions about who pays before Medicare asked once somebody has both.
  for (const m of now.filter((c) => c.type.startsWith('medicare'))) if (!m.msp && now.some((c) => !c.type.startsWith('medicare') && !['grant', 'county', 'self_pay'].includes(c.type))) out.push({ key: `msp:${m.id}`, message: `The Medicare Secondary Payer questions are not answered for ${m.name}.`, coverage_ids: [m.id] });
  const original = now.find((c) => c.type === 'medicare_b'); const advantage = now.find((c) => c.type === 'medicare_advantage');
  if (original && advantage) out.push({ key: `advantage:${original.id}`, message: `${advantage.name} replaces original Medicare while the member is in it. End one of the two for these dates.`, coverage_ids: [original.id, advantage.id] });
  return out;
}

/** Whether an answer covers a date of service: it was asked for that date, or the payer's own dates in the answer include it. */
export function answerCovers(check: { service_date: string | null; coverage_start: string | null; coverage_end: string | null }, date: string): boolean {
  if (check.service_date === date) return true; if (!check.service_date || check.service_date < date) return false;
  return Boolean(check.coverage_start && check.coverage_start <= date);
}
