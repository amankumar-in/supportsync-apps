// The health record at a glance: one card for each thing that is asked about, in one order that never changes. A card says “Not asked yet” with Add, the answer “there is none” with Edit, or
// what is on file with Edit; only its words and its button change. Medicines stand wide on top with allergies and family history beside them, then the rest three in a row; on a phone they are
// lines of one card. Drawn from design/member-pages (after Epic's storyboard and athenaOne's chart).
import { Button } from 'antd';
import { Link } from 'react-router';
import { Fragment, type ReactNode } from 'react';
import { Icon } from '../../../ui/Icon';
import { conditionName } from '../../../lib/condition-names';
import { agencyToday, formatDate } from '../../../lib/format';
import { medicineWords } from '../../../lib/medicine-words';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { useSize } from '../../../ui/size';
import type { ChartView } from '../api';
import { noneWords } from './HealthEntry';
import { HISTORY, type HistoryKind } from './HealthCards';
import { readingLines } from './Vitals';

export type GridPart = 'allergies' | 'medications' | 'problems' | 'vitals' | 'stays' | 'immunizations' | HistoryKind | 'pregnancy';
export interface GridCard {
  part: GridPart; /** May this person add to it, or change what is in it? */ may: boolean; /** The part in full, when this person may open it. */ to?: string;
  add: () => void; /** Opens what is on file to change it. */ edit: () => void;
}
const TITLE: Record<GridPart, string> = { allergies: 'Allergies', medications: 'Medicines', problems: 'Conditions', vitals: 'Vital signs', stays: 'Hospital stays', immunizations: 'Vaccines', procedure: 'Surgeries', family: HISTORY.family.title, social: HISTORY.social.title, pregnancy: 'Pregnancy' };
const ORDER: GridPart[] = ['problems', 'vitals', 'stays', 'immunizations', 'procedure', 'social', 'pregnancy'];
// The measurements that stand on the card, in this order; any other stands there only when it is outside its range.
const VITALS = ['systolic', 'weight_lb', 'oxygen_saturation', 'pulse'];
const bare = (value: string) => value.replace(/ mm Hg$/, '').replace(/ %$/, '%');
/** In one sentence only the first name is capitalized; a name in capital letters stays. */
const sentence = (words: string[]) => words.map((w, i) => (i && /^[A-Z][a-z]/.test(w) && !/^[A-Z]\w*-/.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w)).join(', ');
const day = (v: unknown) => String(v ?? '').slice(0, 10);

export function HealthGrid({ chart, pregnancies, cards, first, solid, onOpen }: { chart: ChartView; pregnancies: RecordRow[]; cards: GridCard[]; /** The name the member goes by. */ first: string; /** Nothing else on the page holds the one solid button. */ solid: boolean; onOpen: (part: GridPart, record: RecordRow) => void }) {
  const { option, picklist, personName } = useMeta(); const phone = useSize() === 'phone';
  const sources = picklist('med_source')?.options ?? [];
  type Line = { key: string; /** A social need (a Z code): no illness, so it stands under a heading of its own. */ social?: boolean; name: string; under?: string; fact?: ReactNode; said?: string; bad?: boolean; open?: () => void };
  const entry = (part: GridPart) => (r: RecordRow, name: unknown, under?: string, fact?: ReactNode, bad?: boolean): Line => ({ key: r.id, name: String(name ?? ''), under: under || undefined, fact, bad, open: () => onOpen(part, r) });
  const text = (...v: unknown[]) => v.filter(Boolean).map(String).join(', ');
  const word = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : null);
  const linesOf = (part: GridPart): Line[] => {
    switch (part) {
      case 'allergies': return chart.allergies.list.map((r) => entry(part)(r, r.allergen, text(r.reaction, r.severity && r.severity !== 'unknown' ? word('allergy_severity', r.severity)?.toLowerCase() : null), undefined, String(r.severity) === 'life_threatening'));
      case 'medications': return chart.medications.active.map((r) => entry(part)(r, r.name, text(r.dose, r.frequency)));
      // Illnesses first, then housing and other social needs (the Z codes).
      case 'problems': return [...chart.problems.active].sort((a, b) => Number(/^Z/i.test(String(a.code ?? ''))) - Number(/^Z/i.test(String(b.code ?? '')))).map((r) => ({ ...entry(part)(r, conditionName(String(r.description ?? ''), r.code ? String(r.code) : null), r.onset_date || r.diagnosed_on ? `Since ${String(r.onset_date ?? r.diagnosed_on).slice(0, 4)}` : ''), social: /^Z/i.test(String(r.code ?? '')) }));
      case 'vitals': {
        const order = (key: string) => (VITALS.indexOf(key) + 1 || VITALS.length + 1);
        const all = readingLines(chart); const usual = all.filter((l) => VITALS.includes(l.key) || l.flag);
        return (usual.length ? usual : all).sort((a, b) => order(a.key) - order(b.key)).map((l) => ({
          key: l.key, name: l.label, said: l.key === 'pulse' ? `pulse ${l.value.replace(/ per minute$/, '')}` : l.key === 'oxygen_saturation' ? `oxygen ${bare(l.value)}` : bare(l.value),
          fact: <>{bare(l.value)}{l.flag && <span className="hg-warn"> {l.flag === 'high' ? 'High' : 'Low'}</span>}</>,
        }));
      }
      case 'stays': return chart.transitions.map((r) => entry(part)(r, r.facility || word('transition_type', r.type), text(r.discharge_date ? `${r.admit_date && day(r.admit_date) !== day(r.discharge_date) ? `${formatDate(r.admit_date)} to ` : ''}${formatDate(r.discharge_date)}` : r.admit_date ? `Since ${formatDate(r.admit_date)}` : null, r.reason)));
      case 'immunizations': return chart.immunizations.map((r) => entry(part)(r, /^influenza/i.test(String(r.vaccine)) ? 'Flu' : r.vaccine, r.given_on ? formatDate(r.given_on) : r.status === 'declined' ? 'Declined' : 'Due', undefined, r.status !== 'given' && r.status !== 'reported'));
      case 'pregnancy': return pregnancies.map((r) => entry(part)(r, r.ended_on ? option('pregnancy_outcome', r.outcome)?.label ?? 'Pregnancy ended' : r.due_date ? `Due ${formatDate(r.due_date)}` : 'Pregnant'));
      case 'family': return chart.histories.filter((h) => h.kind === part).map((r) => entry(part)(r, word('family_relationship', r.relationship) ?? r.name, [[r.relationship ? r.name : null, r.age_at_onset ? `at about ${String(r.age_at_onset)}` : null].filter(Boolean).join(' '), r.detail, r.deceased ? 'Died' : null].filter(Boolean).join('. ')));
      default: return chart.histories.filter((h) => h.kind === part).map((r) => entry(part)(r, r.name, text(r.happened_on ? formatDate(r.happened_on) : r.happened_text, r.detail)));
    }
  };
  /** The answer “there is none” or “not known”, with who gave it. */
  const noneOf = (part: GridPart): { words: string; by?: string } | null => {
    if (part === 'vitals' || part === 'pregnancy') return null;
    const said = chart.none[part];
    if (said) return { words: said.answer === 'unknown' ? 'Not known' : 'None', by: `${said.source === 'member' ? `${first} reported` : `${sources.find((o) => o.value === said.source)?.label ?? said.source}, recorded by ${said.by}`}, ${formatDate(said.on)}` };
    if (part === 'allergies') { const a = chart.allergies; return a.noKnownAllergies ? { words: noneWords('allergies'), by: a.reviewed ? [a.reviewed.by && `Recorded by ${personName(a.reviewed.by)}`, formatDate(a.reviewed.on)].filter(Boolean).join(', ') : undefined } : null; }
    if (part === 'medications') { const n = chart.medications.none; return n ? { words: noneWords('medications'), by: `Recorded by ${n.by}, ${formatDate(n.on)}` } : null; }
    return null;
  };
  /** What a medicine was before: the same medicine at another strength, stopped in the last three months. */
  const was = (r: RecordRow) => {
    const same = (n: unknown) => String(n ?? '').split(' ')[0]!.toLowerCase();
    const old = chart.medications.stopped.find((x) => same(x.name) === same(r.name) && x.stop_date && (x.dose ?? x.name) !== (r.dose ?? r.name) && Date.parse(day(x.stop_date)) > Date.now() - 90 * 86_400_000);
    return old ? `Was ${String(old.dose ?? old.name)} until ${formatDate(old.stop_date)}` : null;
  };
  const by = new Map(cards.map((c) => [c.part, c]));
  const card = (part: GridPart) => {
    const c = by.get(part); if (!c) return null;
    const lines = linesOf(part); const none = lines.length ? null : noneOf(part); const unasked = !lines.length && !none; const nothing = part === 'vitals' ? 'Not measured yet' : part === 'pregnancy' ? 'Nothing yet' : 'Not asked yet';
    const warn = part === 'allergies' && unasked; // An allergy nobody asked about can harm: it is said in amber and asked for first.
    const said = warn ? <span className="hg-ask"><Icon name="error" on size={16} />{nothing}</span> : nothing;
    const act = c.may && <Button type={warn && solid ? 'primary' : 'default'} aria-label={`${unasked ? 'Add' : 'Edit'}: ${TITLE[part]}`} onClick={unasked ? c.add : c.edit}>{unasked ? 'Add' : 'Edit'}</Button>;
    const measured = part === 'vitals' && chart.vitals.latest ? formatDate(chart.vitals.latest.taken_at).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '') : null;
    // A phone says the answer in words under the name of the part; the medicines, a row each, have a card of their own.
    const inWords = part === 'allergies' ? chart.allergies.list.map((r) => [r.allergen, r.severity && r.severity !== 'unknown' ? word('allergy_severity', r.severity)?.toLowerCase() : null].filter(Boolean).join(', ')).join('. ')
      : part === 'vitals' ? lines.map((l) => l.said).join(', ')
      : part === 'family' ? chart.histories.filter((h) => h.kind === 'family').map((r) => [word('family_relationship', r.relationship), r.name ? String(r.name).toLowerCase() : null].filter(Boolean).join(', ')).join('. ')
      : part === 'problems' ? [sentence(lines.filter((l) => !l.social).map((l) => l.name)), lines.some((l) => l.social) ? `Social needs: ${sentence(lines.filter((l) => l.social).map((l) => l.name)).replace(/^./, (c) => c.toLowerCase())}` : ''].filter(Boolean).join('. ') : lines.map((l) => l.name).join(', ');
    return (
      <section key={part} className={`pg-panel hg-card hg-${part}`} aria-label={TITLE[part]}>
        <header><h2>{c.to && !unasked ? <Link to={c.to}>{TITLE[part]}</Link> : TITLE[part]}</h2>{act}</header>
        {phone && part !== 'medications' ? <p className={unasked ? 'hg-said is-open' : 'hg-said'}>{none ? none.words : unasked ? said : inWords}{!unasked && measured && <small>Measured {measured}</small>}</p>
          : none ? <p className="hg-none">{none.words}<small>{none.by}</small></p>
          : unasked ? <p className="hg-said is-open">{said}</p>
          : part === 'medications' ? (
            <table className="hg-meds"><tbody>{chart.medications.active.map((r) => { const before = was(r); const m = medicineWords(String(r.name ?? ''), r.dose ? String(r.dose) : null, r.frequency ? String(r.frequency) : null); return (
              <tr key={r.id}><td><button type="button" onClick={() => onOpen(part, r)}><b>{m.name}</b></button>{m.strength && <span> {m.strength}</span>}{Boolean(r.allergy_warning) && <small className="hg-bad">Allergy</small>}{phone && m.often && <small className="is-often">{m.often}</small>}{phone && before && <small className="hg-warn">{before}</small>}</td>{!phone && <><td>{String(r.indication ?? '')}</td><td>{m.often}{before && <small className="hg-warn">{before}</small>}</td></>}</tr>
            ); })}</tbody></table>
          ) : (
            <ul className={part === 'vitals' ? 'hg-lines is-facts' : 'hg-lines'}>
              {lines.map((l, i) => <Fragment key={l.key}>{l.social && !lines[i - 1]?.social && <li className="hg-sub">Social needs</li>}<li>{l.open ? <button type="button" onClick={l.open}>{l.name}</button> : <span>{l.name}</span>}{l.under && <small className={l.bad ? 'hg-bad' : undefined}>{l.under}</small>}{l.fact && <b>{l.fact}</b>}</li></Fragment>)}
              {measured && <li><small>Measured {measured}</small></li>}
            </ul>
          )}
      </section>
    );
  };
  if (phone) {
    // What nobody asked about an allergy stands by itself on top; else the lines keep their one order, the unanswered before the answered when nothing much is on file.
    const order: GridPart[] = ['allergies', 'problems', 'vitals', 'stays', 'family', 'social', 'immunizations', 'procedure', 'pregnancy'];
    const ask = !linesOf('allergies').length && !noneOf('allergies'); const medicines = linesOf('medications').length > 0;
    return (
      <div className="hg">
        {ask && <div className="hg-one">{card('allergies')}</div>}
        {medicines && card('medications')}
        <div className="hg-one">{(medicines ? order : (['medications', ...order] as GridPart[])).filter((p) => !(ask && p === 'allergies')).map(card)}</div>
      </div>
    );
  }
  // With no medicines on file the wide card has nothing to show: every part is one card of the same size, what was not asked first.
  if (!linesOf('medications').length) {
    const all: GridPart[] = ['allergies', 'medications', 'problems', 'vitals', 'stays', 'family', 'social', 'immunizations', 'procedure', 'pregnancy'];
    const answered = (p: GridPart) => Number(linesOf(p).length > 0 || Boolean(noneOf(p)));
    return <div className="hg-rest">{[...all].sort((a, b) => answered(a) - answered(b)).map(card)}</div>;
  }
  return (
    <div className="hg">
      <div className="hg-top">{card('medications')}<div className="hg-side">{card('allergies')}{card('family')}</div></div>
      <div className="hg-rest">{ORDER.map(card)}</div>
    </div>
  );
}
