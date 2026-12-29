// The health record of a member, one place of their page: what is on file first, the most pressing on top, and one button that adds any kind of entry. What nobody has asked about yet stands
// together at the end under one title, each with the way to say that there is none and to add it. `?section=` opens one part alone and in full, `?add=` the window of one kind.
// Precedents: athenaOne's chart (one scroll, a part with its own add), Epic's storyboard (allergies and the last readings always beside the lists); chips after Home (ui/Cards.tsx).
import { Button, Drawer, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useAsked } from '../../../lib/asked';
import { agencyToday, dueWords, formatDate } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { useSize } from '../../../ui/size';
import { count } from '../../../lib/format';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { PlaceActions } from '../../../platform/Places';
import { RecordForm } from '../../../platform/RecordForm';
import { Band, Chips, type ChipItem } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import { AskAdmin } from '../../../platform/denied';
import { MoreActions, Nothing } from '../../../ui/Page';
import { ImmunizationDrawer } from '../../immunizations/ImmunizationDrawer';
import { errorText, useChart } from '../api';
import { AddProblem } from './AddProblem';
import { SectionPanel, type PanelKind } from './SectionPanel';
import { Allergies, Conditions, History, MedicinesShort, Pregnancies, stayDue, Stays, Vaccines, type HistoryKind } from './HealthCards';
import { AnswerDialog, HealthEntry, type AnswerKind, type EntryKind } from './HealthEntry';
import { HealthGrid, type GridCard, type GridPart } from './HealthGrid';
import { HistoryDialog } from './HistoryDialog';
import { calledOf, stayWord, useHealthChanged } from './kit';
import { LastReadings, Vitals } from './Vitals';
import '../../../styles/health-record.css';

type Section = 'allergies' | 'problems' | 'vitals' | 'stays' | 'immunizations' | 'history' | 'pregnancy';
/** Old addresses name a part that is one with others now, or that stands in a place of its own. */
const ALSO: Record<string, Section> = { procedure: 'history', family: 'history', social: 'history' };
const ELSEWHERE = { medications: 'medicines', labs: 'orders' } as const;
const HISTORIES: HistoryKind[] = ['procedure', 'family', 'social'];
const TITLES: Record<Section, string> = { allergies: 'Allergies', problems: 'Conditions', vitals: 'Vital signs', stays: 'Hospital stays', immunizations: 'Vaccines', history: 'History', pregnancy: 'Pregnancy' };

/** A record that came from somewhere else and holds entries that are not on the chart yet. */
function useIncoming(memberId: string): RecordRow[] {
  const { can } = useMeta();
  return useRecords('outside_record', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['review', 'unmatched'] }], sort: [{ field: 'received_at', dir: 'desc' }], pageSize: 3 }, can('outside_record.view')).data?.records ?? [];
}
function Incoming({ rows }: { rows: RecordRow[] }) {
  const phone = useSize() === 'phone';
  return <>{rows.map((r) => (
    <section key={r.id} className="pg-panel hg-came" aria-label="Record from another place">
      <span aria-hidden><Icon name="file" size={20} /></span>
      <p><b>{r.sender ? `Record from ${String(r.sender)}` : String(r.title || r.number)}</b><small>{Number(r.to_review) > 0 ? phone ? `${count(Number(r.to_review), 'entry', 'entries')} to add` : `${Number(r.to_review)} ${Number(r.to_review) === 1 ? 'entry is' : 'entries are'} not in this health record yet` : 'Not reviewed yet'}</small></p>
      <Link to={`/clinical/outside-records/${r.id}`}><Button type="primary">Review</Button></Link>
    </section>
  ))}</>;
}

export function HealthRecordTab({ member }: { member: RecordRow }) {
  const id = String(member.id); const chart = useChart(id); const changed = useHealthChanged(); const { can } = useMeta(); const [params] = useSearchParams(); const navigate = useNavigate(); const name = calledOf(member);
  const [form, setForm] = useState<{ object: string; record: RecordRow } | null>(null); const [open, setOpen] = useState<{ kind: EntryKind; id: string } | null>(null); const came = useIncoming(member.id); const [panel, setPanel] = useState<PanelKind | null>(null); const [shown, setShown] = useState<Section | null>(null); const [vaccine, setVaccine] = useState<RecordRow | null>(null); const [history, setHistory] = useState<{ kind: HistoryKind; record: RecordRow } | null>(null); const [ask, setAsk] = useState<{ part: AnswerKind; run: () => void } | null>(null); const [medicine, setMedicine] = useState(false);
  const add = { condition: useAsked('condition'), allergy: useAsked('allergy'), vitals: useAsked('vitals'), vaccine: useAsked('vaccine'), stay: useAsked('stay'), procedure: useAsked('procedure'), family: useAsked('family'), social: useAsked('social'), pregnancy: useAsked('pregnancy') };
  const pregnancies = useRecords('pregnancy', { filters: [{ field: 'member_id', op: 'eq', value: id }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 20 }, can('pregnancy.view')).data?.records ?? [];
  const wanted = params.get('section'); const elsewhere = wanted ? ELSEWHERE[wanted as keyof typeof ELSEWHERE] : undefined; if (elsewhere) return <Navigate replace to={memberAddress(id, elsewhere)} />;
  if (chart.error && !chart.data) return <Nothing title="The health record could not be loaded" action={<Button onClick={() => void chart.refetch()}>Try again</Button>}>{errorText(chart.error)}</Nothing>;
  if (!chart.data) return <Skeleton active paragraph={{ rows: 12 }} />;
  const c = chart.data; const histories = (k: HistoryKind) => c.histories.filter((h) => h.kind === k); const today = agencyToday();
  const href = (section: string | null) => { const next = new URLSearchParams(params); next.delete('add'); if (section) next.set('section', section); else next.delete('section'); return `?${next}`; };
  // A program decides which parts it uses (Admin, Health record). What has something in it is never left out, and an allergy never is.
  const used = (part: string) => !c.sections || c.sections.includes(part);
  const may = { condition: can('diagnosis.create'), allergy: can('allergy.create'), vitals: can('vital_sign.create'), vaccine: can('immunization.create'), stay: can('transition_event.create'), history: can('health_history.create'), pregnancy: can('pregnancy.create') };
  // What this person may not see is left out: an empty list of theirs does not mean that nobody has asked.
  const sees: Record<Section, boolean> = { allergies: can('allergy.view'), problems: can('diagnosis.view'), vitals: can('vital_sign.view'), stays: can('transition_event.view'), immunizations: can('immunization.view'), history: can('health_history.view'), pregnancy: can('pregnancy.view') };
  if (!Object.values(sees).some(Boolean)) return can('medication.view') ? <MedicinesShort chart={c} memberId={id} /> : <Nothing title="Your role can’t open the health record"><AskAdmin /></Nothing>;
  const stay = sees.stays ? stayDue(c) : null; const followUp = stay;
  const entry = (kind: EntryKind) => (r: RecordRow) => setOpen({ kind, id: r.id }); const one = wanted ? ALSO[wanted] ?? (wanted as Section) : null;

  const card = (section: Section, whole?: boolean): ReactNode => {
    if (!sees[section]) return null;
    switch (section) {
      case 'allergies': return <Allergies key="a" chart={c} whole={whole} onOpen={entry('allergy')} onAdd={may.allergy ? add.allergy[2] : undefined} onNone={may.allergy ? () => setAsk({ part: 'allergies', run: add.allergy[2] }) : undefined} />;
      case 'problems': return (c.problems.active.length + c.problems.resolved.length > 0 || whole) && <Conditions key="p" chart={c} whole={whole} onOpen={entry('diagnosis')} onAdd={may.condition ? add.condition[2] : undefined} onChanged={changed} />;
      case 'vitals': return whole ? <Vitals key="v" chart={c} onAdd={may.vitals ? add.vitals[2] : undefined} onEdit={(r) => setForm({ object: 'vital_sign', record: r })} /> : c.vitals.recent.length > 0 && <LastReadings key="v" chart={c} all={href('vitals')} onAdd={may.vitals ? add.vitals[2] : undefined} onEdit={(r) => setForm({ object: 'vital_sign', record: r })} />;
      case 'stays': return (c.transitions.length > 0 || whole) && <Stays key="s" chart={c} whole={whole} onAdd={may.stay ? add.stay[2] : undefined} />;
      case 'immunizations': return (c.immunizations.length > 0 || whole) && <Vaccines key="i" chart={c} member={member} whole={whole} onOpen={setVaccine} onAdd={may.vaccine ? add.vaccine[2] : undefined} />;
      case 'history': return HISTORIES.filter((k) => histories(k).length > 0).map((k) => <History key={k} kind={k} rows={histories(k)} whole={whole} onAdd={may.history ? add[k][2] : undefined} onOpen={can('health_history.edit') ? (r) => setHistory({ kind: k, record: r }) : undefined} />);
      case 'pregnancy': return pregnancies.length > 0 && <Pregnancies key="g" rows={pregnancies} />;
      default: return null;
    }
  };
  const all = [
    { key: 'allergies', label: 'Allergies', count: c.allergies.list.length }, { key: 'problems', label: 'Conditions', count: c.problems.active.length }, { key: 'vitals', label: 'Vital signs', count: c.vitals.recent.length },
    { key: 'stays', label: 'Hospital stays', count: c.transitions.length, late: Boolean(stay && String(stay.follow_up_due).slice(0, 10) < today) }, { key: 'immunizations', label: 'Vaccines', count: c.immunizations.length }, { key: 'history', label: 'History', count: c.histories.length }, { key: 'pregnancy', label: 'Pregnancy', count: pregnancies.length },
  ].filter((x): x is { key: Section; label: string; count: number; late?: boolean } => sees[x.key as Section]);
  const chosen = one ? all.find((x) => x.key === one) : undefined; const filled = all.filter((x) => x.count > 0 || x === chosen);
  const chips: ChipItem[] = [{ key: 'all', label: 'Everything', to: href(null), on: !chosen }, ...filled.map((x) => ({ key: x.key, label: x.label, count: x.count || undefined, late: x.late, to: href(x.key), on: x === chosen }))];

  // One card for each thing that is asked about, in one order that never changes (HealthGrid).
  // Edit and Add open the one panel of the part; vital signs, vaccines, stays and pregnancy have forms of their own, so their panel is the part in full.
  const inPanel: Partial<Record<GridPart, PanelKind>> = { allergies: 'allergies', medications: 'medications', problems: 'problems', procedure: 'procedure', family: 'family', social: 'social' };
  const part = (p: GridPart, allowed: boolean, run: () => void, to?: string, asks?: AnswerKind): GridCard => {
    const panel = inPanel[p]; const open = panel ? () => setPanel(panel) : () => setShown(p as Section);
    return { part: p, may: allowed, to, edit: open, add: panel ? open : asks ? () => setAsk({ part: asks, run }) : run };
  };
  const cards = [
    sees.allergies && part('allergies', may.allergy, add.allergy[2], href('allergies'), 'allergies'),
    can('medication.view') && used('medications') && part('medications', can('medication.create') || can('medication_reconciliation.create'), () => setMedicine(true), memberAddress(id, 'medicines'), 'medications'),
    sees.problems && (used('problems') || c.problems.active.length > 0) && part('problems', may.condition, add.condition[2], href('problems'), 'problems'),
    sees.vitals && (used('vitals') || c.vitals.recent.length > 0) && part('vitals', may.vitals, add.vitals[2], href('vitals')),
    sees.stays && (used('stays') || c.transitions.length > 0) && part('stays', may.stay, add.stay[2], href('stays'), 'stays'),
    sees.immunizations && (used('immunizations') || c.immunizations.length > 0) && part('immunizations', may.vaccine, add.vaccine[2], href('immunizations'), 'immunizations'),
    ...HISTORIES.map((k) => sees.history && (used(k) || histories(k).length > 0) && part(k, may.history, add[k][2], href(k), k)),
    sees.pregnancy && (pregnancies.length > 0 || (used('pregnancy') && member.sex_at_birth === 'female')) && part('pregnancy', may.pregnancy, add.pregnancy[2], href('pregnancy')),
  ].filter((x): x is GridCard => Boolean(x));
  const openPart = (p: GridPart, r: RecordRow) => {
    if (p === 'allergies') entry('allergy')(r); else if (p === 'problems') entry('diagnosis')(r); else if (p === 'medications') entry('medication')(r);
    else if (p === 'immunizations') setVaccine(r); else if (p === 'stays') navigate(`/clinical/hospital-follow-ups/${r.id}`); else if (p === 'pregnancy') navigate(`/clinical/pregnancies/${r.id}`);
    else if (p !== 'vitals' && can('health_history.edit')) setHistory({ kind: p, record: r });
  };
  const due = followUp ? dueWords(String(followUp.follow_up_due).slice(0, 10), today) : null;
  const saved = (close: () => void) => () => { close(); changed(); };
  return (
    <div className="mhl plc-stack">
      <PlaceActions>
        <MoreActions label="More for the health record" items={[...(can('outside_record.view') ? [{ key: 'others', label: <Link to={memberAddress(id, 'health', 'outside-records')}>Records from other places</Link> }] : []), ...(can('medication.view') ? [{ key: 'medicines', label: <Link to={memberAddress(id, 'medicines')}>Medicine orders, doses and pharmacy</Link> }] : []), { key: 'summary', label: <Link to={memberAddress(id, 'health', 'chart-summary')}>One-page health summary</Link> }, ...(can('lab_result.create') ? [{ key: 'result', label: <Link to={`${memberAddress(id, 'orders')}&add=result`}>Add a test result</Link> }] : []), ...(can('outside_record.create') ? [{ key: 'record', label: <Link to={`${memberAddress(id, 'health', 'outside-records')}&add=record`}>Add a record from another place</Link> }] : []), ...(can('transition_event.view') ? [{ key: 'stays', label: <Link to="/clinical/hospital-follow-ups">Follow-ups of all members</Link> }] : []), ...(can('immunization.view') ? [{ key: 'registry', label: <Link to="/clinical/immunization-registry">State vaccine registry</Link> }] : []), ...(can('setup.customize') ? [{ key: 'setup', label: <Link to="/setup/health-record">Health record settings</Link> }] : [])]} />
      </PlaceActions>

      {followUp && <Band mark={<Icon name={due!.look === 'is-late' ? 'late' : 'phone'} size={24} />} title={`Follow up after the ${stayWord(followUp.type)}`} actions={<Link to={`/clinical/hospital-follow-ups/${followUp.id}`}><Button type="primary">Open the follow-up</Button></Link>}>{[followUp.facility, followUp.discharge_date && `left ${formatDate(followUp.discharge_date)}`].filter(Boolean).map(String).join(', ')}{'. '}{due!.look === 'is-late' ? <span className="is-late">{due!.words}.</span> : `Reach ${name} by ${due!.words === 'Today' ? 'today' : due!.words}.`}</Band>}
      {chosen ? <><Chips label="Parts of the health record" items={chips} />{card(chosen.key, true)}{chosen.key === 'history' && !c.histories.length && <Nothing title="No history on file" />}{chosen.key === 'pregnancy' && !pregnancies.length && <Nothing title="No pregnancy on file" />}</>
        : <><Incoming rows={came} /><HealthGrid chart={c} pregnancies={pregnancies} cards={cards} first={name} solid={!came.length} onOpen={openPart} /></>}

      {panel && <SectionPanel part={panel} memberId={id} memberName={[member.first_name, member.last_name].filter(Boolean).join(' ') || name} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); changed(); }}
        rows={panel === 'allergies' ? c.allergies.list : panel === 'medications' ? c.medications.active : panel === 'problems' ? c.problems.active : histories(panel)}
        none={c.none[panel] ?? ((panel === 'allergies' && c.allergies.noKnownAllergies) || (panel === 'medications' && c.medications.none) ? { answer: 'none' } : null)}
        mayAdd={panel === 'allergies' ? may.allergy : panel === 'medications' ? can('medication.create') : panel === 'problems' ? may.condition : may.history}
        mayNone={panel === 'medications' ? can('medication_reconciliation.create') : panel === 'allergies' ? may.allergy : panel === 'problems' ? may.condition : may.history}
        onPickCondition={() => { setPanel(null); add.condition[2](); }}
        onDetails={(r) => { const at = panel; setPanel(null); if (at === 'allergies') entry('allergy')(r); else if (at === 'medications') entry('medication')(r); else if (at === 'problems') entry('diagnosis')(r); else setHistory({ kind: at as HistoryKind, record: r }); }} />}
      {shown && <Drawer open size={500} rootClassName="sec-panel" title={TITLES[shown]} onClose={() => setShown(null)}><div className="mhl">{card(shown, true)}</div></Drawer>}
      {open && <HealthEntry kind={open.kind} id={open.id} onClose={() => setOpen(null)} onChanged={changed} onEdit={(r) => { setOpen(null); setForm({ object: open.kind, record: r }); }} />}
      {medicine && <RecordForm object="medication" open title="Add medicine" defaults={{ member_id: id, status: 'active' }} onClose={() => setMedicine(false)} onSaved={saved(() => setMedicine(false))} />}
      {form && <RecordForm object={form.object} open record={form.record} onClose={() => setForm(null)} onSaved={saved(() => setForm(null))} />}
      {add.condition[0] && may.condition && <AddProblem memberId={id} release={c.icd10.release} onClose={add.condition[1]} onSaved={saved(add.condition[1])} />}
      {add.allergy[0] && may.allergy && <RecordForm object="allergy" open title="Add allergy" defaults={{ member_id: id, status: 'active' }} onClose={add.allergy[1]} onSaved={saved(add.allergy[1])} />}
      {add.vitals[0] && may.vitals && <RecordForm object="vital_sign" open title="Add vital signs" defaults={{ member_id: id, taken_at: new Date().toISOString() }} onClose={add.vitals[1]} onSaved={saved(add.vitals[1])} />}
      {(vaccine || (add.vaccine[0] && may.vaccine)) && <ImmunizationDrawer key={vaccine?.id ?? 'new'} member={member} record={vaccine ?? undefined} onClose={() => (vaccine ? setVaccine(null) : add.vaccine[1]())} onSaved={saved(() => (vaccine ? setVaccine(null) : add.vaccine[1]()))} />}
      {add.stay[0] && may.stay && <RecordForm object="transition_event" open title="Record a hospital stay" defaults={{ member_id: id, learned_on: today }} onClose={add.stay[1]} onSaved={saved(add.stay[1])} />}
      {add.pregnancy[0] && may.pregnancy && <RecordForm object="pregnancy" open title="Record a pregnancy" defaults={{ member_id: id }} onClose={add.pregnancy[1]} onSaved={(r) => navigate(`/clinical/pregnancies/${r.id}`)} />}
      {HISTORIES.map((k) => add[k][0] && may.history && <HistoryDialog key={k} kind={k} memberId={id} onClose={add[k][1]} onSaved={saved(add[k][1])} />)}
      {history && <HistoryDialog {...history} memberId={id} onClose={() => setHistory(null)} onSaved={saved(() => setHistory(null))} />}
      {ask && <AnswerDialog kind={ask.part} memberId={id} said={ask.part === 'allergies' || ask.part === 'medications' ? undefined : c.none[ask.part]} mayNone={ask.part === 'medications' ? can('medication_reconciliation.create') : true} onAdd={ask.run} onClose={() => setAsk(null)} onDone={saved(() => setAsk(null))} />}
    </div>
  );
}
