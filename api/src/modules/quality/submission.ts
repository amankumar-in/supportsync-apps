// Quality results in the formats that receiving programs publish. HL7 FHIR R4: one summary MeasureReport per measure, as the implementation guide "Data Exchange for Quality
// Measures" describes it (summary reporting, hl7.org/fhir/us/davinci-deqm, read 2026-12-24), several in a collection. It holds counts and never a member.
// The results are SupportSync's own calculation (measures.ts). Nothing here says or implies certification, and the file says so in its text.
import { randomUUID } from 'node:crypto';
import { rateOf, type Line, type Measure } from './measures.js';

export interface Result { measure: Measure; lines: Line[] }
interface Counts { initial: number; excluded: number; numerator: number; exception: number; score: number | null }
const DEQM = 'http://hl7.org/fhir/us/davinci-deqm/StructureDefinition'; const TERMS = 'http://terminology.hl7.org/CodeSystem';
export const NOT_CERTIFIED = 'Calculated by SupportSync from the chart. Not certified electronic clinical quality measure software.';

const scoreOf = (numerator: number, counted: number) => (counted ? Math.round((numerator / counted) * 10_000) / 10_000 : null);
/** The populations of a measure. The numerator is what the measure counts: for a measure where lower is better, the members with the poor result. */
export function countsOf(m: Pick<Measure, 'higher'>, lines: Line[]): Counts {
  const r = rateOf(m, lines); const numerator = m.higher ? r.met : r.gap; return { initial: r.eligible, excluded: r.excluded, numerator, exception: r.exception, score: scoreOf(numerator, r.met + r.gap) };
}
/** The rates a measure publishes: one, or one per part and the whole last (tobacco: screened, users helped, both). */
function groupsOf({ measure: m, lines }: Result): Array<{ code: string; label: string; counts: Counts }> {
  const parts = (m.parts ?? []).map((p) => {
    // Somebody whom this part does not ask about (no tobacco user) is not in its population.
    const mine = lines.filter((l) => l.standing === 'excluded' || l.standing === 'exception' || typeof l.part?.[p.key] === 'boolean').map((l) => (l.standing === 'met' || l.standing === 'gap' ? { ...l, standing: l.part![p.key] ? 'met' as const : 'gap' as const } : l));
    return { code: p.key.replace(/_/g, '-'), label: p.label, counts: countsOf({ higher: true }, mine) };
  });
  return [...parts, { code: 'main', label: m.name, counts: countsOf(m, lines) }];
}

export function measureReports(agency: { name: string; npi: string | null }, period: { from: string; to: string }, results: Result[], at: Date) {
  const text = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const entry = results.filter((r) => r.measure.id && r.measure.source).map((r) => {
    const m = r.measure; const id = randomUUID(); const code = (system: string, c: string) => ({ coding: [{ system: `${TERMS}/${system}`, code: c }] });
    return { fullUrl: `urn:uuid:${id}`, resource: {
      resourceType: 'MeasureReport', id, meta: { profile: [`${DEQM}/summary-measurereport-deqm`] }, text: { status: 'generated', div: `<div xmlns="http://www.w3.org/1999/xhtml"><p>${text(`${m.name} (${m.id}${m.version ?? ''})`)}</p><p>${text(NOT_CERTIFIED)}</p></div>` },
      extension: [{ url: `${DEQM}/extension-measureScoring`, valueCodeableConcept: code('measure-scoring', 'proportion') }],
      status: 'complete', type: 'summary', measure: m.source, date: at.toISOString(), reporter: { ...(agency.npi ? { identifier: { system: 'http://hl7.org/fhir/sid/us-npi', value: agency.npi } } : {}), display: agency.name },
      period: { start: period.from, end: period.to }, improvementNotation: code('measure-improvement-notation', m.higher ? 'increase' : 'decrease'),
      group: groupsOf(r).map((x) => ({
        id: x.code, code: { text: x.label },
        population: ([['initial-population', x.counts.initial], ['denominator', x.counts.initial], ['denominator-exclusion', x.counts.excluded], ['numerator', x.counts.numerator], ['denominator-exception', x.counts.exception]] as const).map(([c, count]) => ({ id: `${x.code}-${c}`, code: code('measure-population', c), count })),
        // Nobody counted: there is no score, which is not a score of 0.
        ...(x.counts.score === null ? {} : { measureScore: { value: x.counts.score } }),
      })),
    } };
  });
  return { resourceType: 'Bundle', type: 'collection', timestamp: at.toISOString(), entry };
}

const cell = (v: string | number | null) => { const t = v === null ? '' : String(v); const s = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function resultsCsv(period: { from: string; to: string }, program: string | null, results: Result[]): string {
  const rows: Array<Array<string | number | null>> = [['Measure', 'Measure ID', 'Rate', 'Period start', 'Period end', 'Program', 'Initial population', 'Denominator', 'Denominator exclusions', 'Numerator', 'Denominator exceptions', 'Performance rate (%)', 'Better when']];
  for (const r of results) for (const g of groupsOf(r)) rows.push([r.measure.name, r.measure.id ? `${r.measure.id}${r.measure.version ?? ''}` : null, g.code === 'main' ? 'Whole measure' : g.label, period.from, period.to, program ?? 'All programs', g.counts.initial, g.counts.initial, g.counts.excluded, g.counts.numerator, g.counts.exception, g.counts.score === null ? null : Math.round(g.counts.score * 10_000) / 100, r.measure.higher ? 'Higher' : 'Lower']);
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
