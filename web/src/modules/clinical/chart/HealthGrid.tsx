// The health record at a glance: one card for each thing that is asked about, in one order that never changes. A card says “Not asked yet” with Add, the answer “there is none” with Edit, or
// what is on file with Add; only its words and its button change. Allergies come first. The card's name leads to the part in full. Precedent: Epic's storyboard and athenaOne's chart.
import { Button } from 'antd';
import type { ReactNode } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { Tiles, type RowItem } from '../../../ui/Cards';
import { Status } from '../../../ui/Page';
import type { ChartView } from '../api';
import { noneWords, type AnswerKind } from './HealthEntry';
import { HISTORY, type HistoryKind } from './HealthCards';
import { readingLines } from './Vitals';

export type GridPart = 'allergies' | 'medications' | 'problems' | 'vitals' | 'stays' | 'immunizations' | HistoryKind | 'pregnancy';
export interface GridCard {
  part: GridPart; /** May this person add to it? */ may: boolean; /** The part in full, when this person may open it. */ to?: string;
  add: () => void; /** Opens the choice “there is none” or an entry; without it Add goes straight to the form. */ ask?: () => void;
}
const TITLE: Record<GridPart, string> = { allergies: 'Allergies', medications: 'Medicines', problems: 'Conditions', vitals: 'Vital signs', stays: 'Hospital stays', immunizations: 'Vaccines', procedure: HISTORY.procedure.title, family: HISTORY.family.title, social: HISTORY.social.title, pregnancy: 'Pregnancy' };
const SHOWN = 4;

export function HealthGrid({ chart, pregnancies, cards, onOpen }: { chart: ChartView; pregnancies: RecordRow[]; cards: GridCard[]; onOpen: (part: GridPart, record: RecordRow) => void }) {
  const { option, picklist, personName } = useMeta();
  const sources = picklist('med_source')?.options ?? [];
  type Line = { key: string; name: string; fact?: ReactNode; bad?: boolean; open?: () => void };
  const entry = (part: GridPart) => (r: RecordRow, name: unknown, fact?: ReactNode, bad?: boolean): Line => ({ key: r.id, name: String(name ?? ''), fact, bad, open: () => onOpen(part, r) });
  const text = (...v: unknown[]) => v.filter(Boolean).map(String).join(', ');
  const linesOf = (part: GridPart): Line[] => {
    switch (part) {
      case 'allergies': return chart.allergies.list.map((r) => entry(part)(r, r.allergen, text(r.reaction), ['severe', 'life_threatening'].includes(String(r.severity))));
      case 'medications': return chart.medications.active.map((r) => entry(part)(r, r.name, r.allergy_warning ? 'Allergy' : text(r.dose, r.frequency) || 'Dose not recorded', Boolean(r.allergy_warning)));
      case 'problems': return chart.problems.active.map((r) => entry(part)(r, r.description, text(r.code)));
      case 'vitals': return readingLines(chart).map((l) => ({ key: l.key, name: l.label, fact: l.flag ? <Status tone="warn">{`${l.value}, ${l.flag}`}</Status> : l.value }));
      case 'stays': return chart.transitions.map((r) => entry(part)(r, option('transition_type', r.type)?.label ?? r.type, r.discharge_date ? formatDate(r.discharge_date) : r.admit_date ? `Since ${formatDate(r.admit_date)}` : ''));
      case 'immunizations': return chart.immunizations.map((r) => entry(part)(r, r.vaccine, r.given_on ? formatDate(r.given_on) : r.status === 'declined' ? 'Declined' : 'Due', r.status !== 'given' && r.status !== 'reported'));
      case 'pregnancy': return pregnancies.map((r) => entry(part)(r, r.ended_on ? option('pregnancy_outcome', r.outcome)?.label ?? 'Pregnancy ended' : r.due_date ? `Due ${formatDate(r.due_date)}` : 'Pregnant'));
      default: return chart.histories.filter((h) => h.kind === part).map((r) => entry(part)(r, r.name));
    }
  };
  /** The answer “there is none”, with who gave it. */
  const noneOf = (part: GridPart): { words: string; by?: string } | null => {
    if (part === 'allergies') { const a = chart.allergies; return a.noKnownAllergies ? { words: noneWords('allergies'), by: a.reviewed ? [a.reviewed.by && `Recorded by ${personName(a.reviewed.by)}`, formatDate(a.reviewed.on)].filter(Boolean).join(', ') : undefined } : null; }
    if (part === 'medications') { const n = chart.medications.none; return n ? { words: noneWords('medications'), by: `Recorded by ${n.by}, ${formatDate(n.on)}` } : null; }
    const said = part === 'vitals' || part === 'pregnancy' ? undefined : chart.none[part];
    return said ? { words: noneWords(part as AnswerKind), by: `${sources.find((o) => o.value === said.source)?.label ?? said.source}. Recorded by ${said.by}, ${formatDate(said.on)}` } : null;
  };
  const items: RowItem[] = cards.map((c) => {
    const lines = linesOf(c.part); const none = lines.length ? null : noneOf(c.part); const open = !lines.length && !none;
    const asked = c.part !== 'vitals' && c.part !== 'pregnancy'; const run = !lines.length && c.ask ? c.ask : c.add; const word = none ? 'Edit' : 'Add';
    return {
      key: c.part, title: TITLE[c.part], to: lines.length ? c.to : undefined, open: open && asked, tag: open && asked && c.part === 'allergies' ? 'Ask first' : undefined,
      note: none ? undefined : open ? asked ? 'Not asked yet' : 'Nothing yet' : undefined,
      actions: c.may ? <Button aria-label={`${word}: ${TITLE[c.part]}`} onClick={run}>{word}</Button> : undefined,
      body: none ? <p className="mhl-answer">{none.words}<small>{none.by}</small></p> : lines.length ? (
        <ul className="mhl-lines">
          {lines.slice(0, SHOWN).map((l) => <li key={l.key}>{l.open ? <button type="button" onClick={l.open}>{l.name}</button> : <span>{l.name}</span>}{l.fact && <span className={l.bad ? 'mhl-bad' : 'mhl-fact'}>{l.fact}</span>}</li>)}
          {lines.length > SHOWN && <li className="mhl-fact">and {lines.length - SHOWN} more</li>}
        </ul>
      ) : undefined,
    };
  });
  return <Tiles label="Health record" items={items} />;
}
