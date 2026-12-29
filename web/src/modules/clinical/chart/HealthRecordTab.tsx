// The health record of a member, one place of their page: what is on file first, the most pressing on top, and one button that adds any kind of entry. What nobody has asked about yet stands
// together at the end under one title, each with the way to say that there is none and to add it. `?section=` opens one part alone and in full, `?add=` the window of one kind.
// Precedents: athenaOne's chart (one scroll, a part with its own add), Epic's storyboard (allergies and the last readings always beside the lists); chips after Home (ui/Cards.tsx).
import { Button, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useAsked } from '../../../lib/asked';
import { agencyToday, dueWords, formatDate } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { PlaceActions } from '../../../platform/Places';
import { RecordForm } from '../../../platform/RecordForm';
import { ActionMenu } from '../../../ui/ActionMenu';
import { Band, Chips, Tiles, type ChipItem, type RowItem } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import { AskAdmin } from '../../../platform/denied';
import { MoreActions, Nothing, Panel } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { ImmunizationDrawer } from '../../immunizations/ImmunizationDrawer';
import { errorText, useChart } from '../api';
import { AddProblem } from './AddProblem';
import { Allergies, Conditions, History, HISTORY, MedicinesShort, Pregnancies, stayDue, Stays, Vaccines, type HistoryKind } from './HealthCards';
import { AnswerDialog, HealthEntry, noneWords, type AskedPart, type EntryKind } from './HealthEntry';
import { HistoryDialog } from './HistoryDialog';
import { calledOf, stayWord, useHealthChanged } from './kit';
import { LastReadings, Vitals } from './Vitals';
import '../../../styles/health-record.css';

type Section = 'allergies' | 'problems' | 'vitals' | 'stays' | 'immunizations' | 'history' | 'pregnancy';
/** Old addresses name a part that is one with others now, or that stands in a place of its own. */
const ALSO: Record<string, Section> = { procedure: 'history', family: 'history', social: 'history' };
const ELSEWHERE = { medications: 'medicines', labs: 'orders' } as const;
const HISTORIES: HistoryKind[] = ['procedure', 'family', 'social'];

export function HealthRecordTab({ member }: { member: RecordRow }) {
  const id = String(member.id); const chart = useChart(id); const changed = useHealthChanged(); const { can, picklist } = useMeta(); const [params] = useSearchParams(); const navigate = useNavigate(); const wide = ['web', 'tablet'].includes(useSize()); const name = calledOf(member);
  const [form, setForm] = useState<{ object: string; record: RecordRow } | null>(null); const [open, setOpen] = useState<{ kind: EntryKind; id: string } | null>(null); const [vaccine, setVaccine] = useState<RecordRow | null>(null); const [history, setHistory] = useState<{ kind: HistoryKind; record: RecordRow } | null>(null); const [ask, setAsk] = useState<{ part: AskedPart | 'allergies'; run: () => void } | null>(null);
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
  const unasked = sees.allergies && !c.allergies.list.length && !c.allergies.noKnownAllergies; const stay = sees.stays ? stayDue(c) : null; const askAllergies = unasked && may.allergy; const followUp = !askAllergies && stay ? stay : null;
  const entry = (kind: EntryKind) => (r: RecordRow) => setOpen({ kind, id: r.id }); const one = wanted ? ALSO[wanted] ?? (wanted as Section) : null;

  const card = (section: Section, whole?: boolean): ReactNode => {
    if (!sees[section]) return null;
    switch (section) {
      case 'allergies': return askAllergies && !whole ? null : <Allergies key="a" chart={c} whole={whole} onOpen={entry('allergy')} onAdd={may.allergy ? add.allergy[2] : undefined} onNone={may.allergy ? () => setAsk({ part: 'allergies', run: add.allergy[2] }) : undefined} />;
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

  /** What has nothing in it: asked, with who said that there is none and when, or not asked yet. */
  const sources = picklist('med_source')?.options ?? [];
  const empty = (part: AskedPart, title: string, allowed: boolean, run: () => void): RowItem => {
    const said = c.none[part];
    return {
      key: part, title,
      note: said ? <><span className="mhl-answer">{noneWords(part)}</span>{sources.find((o) => o.value === said.source)?.label ?? said.source}. Recorded by {said.by}, {formatDate(said.on)}</> : 'Not asked yet',
      actions: allowed ? <Button aria-label={`${said ? 'Edit' : 'Add'}: ${title}`} onClick={() => setAsk({ part, run })}>{said ? 'Edit' : 'Add'}</Button> : undefined,
    };
  };
  const nones = [
    sees.problems && !c.problems.active.length && !c.problems.resolved.length && used('problems') && empty('problems', 'Conditions', may.condition, add.condition[2]),
    sees.vitals && !c.vitals.recent.length && used('vitals') && { key: 'vitals', title: 'Vital signs', note: 'None taken yet', actions: may.vitals ? <Button aria-label="Add: Vital signs" onClick={add.vitals[2]}>Add</Button> : undefined },
    sees.stays && !c.transitions.length && used('stays') && empty('stays', 'Hospital stays', may.stay, add.stay[2]),
    sees.immunizations && !c.immunizations.length && used('immunizations') && empty('immunizations', 'Vaccines', may.vaccine, add.vaccine[2]),
    ...HISTORIES.map((k) => sees.history && !histories(k).length && used(k) && empty(k, HISTORY[k].title, may.history, add[k][2])),
  ].filter((x): x is RowItem => Boolean(x)); const reported = nones.filter((x) => c.none[x.key]); const unknown = nones.filter((x) => !c.none[x.key]);

  const main = <>{card('allergies')}{card('problems')}{card('stays')}{!wide && card('vitals')}{card('immunizations')}{card('history')}{!wide && medicines()}{!wide && card('pregnancy')}{reported.length > 0 && <Panel title="None reported"><Tiles label="None reported" items={reported} /></Panel>}{unknown.length > 0 && <Panel title="Still to ask"><Tiles label="Still to ask" items={unknown} /></Panel>}</>;
  function medicines(): ReactNode { return can('medication.view') && <MedicinesShort chart={c} memberId={id} />; }
  const side = wide && <>{card('vitals')}{card('pregnancy')}{medicines()}</>;
  const due = followUp ? dueWords(String(followUp.follow_up_due).slice(0, 10), today) : null;
  const saved = (close: () => void) => () => { close(); changed(); };
  return (
    <div className="mhl plc-stack">
      <PlaceActions>
        <MoreActions label="More for the health record" items={[...(can('transition_event.view') ? [{ key: 'stays', label: <Link to="/clinical/hospital-follow-ups">Follow-ups of all members</Link> }] : []), ...(can('immunization.view') ? [{ key: 'registry', label: <Link to="/clinical/immunization-registry">State vaccine registry</Link> }] : []), ...(can('setup.customize') ? [{ key: 'setup', label: <Link to="/setup/health-record">Health record settings</Link> }] : [])]} />
        {Object.values(may).some(Boolean) && <ActionMenu title="Add to the health record" ask="What do you want to add?" groups={[
          { title: 'Health', items: [
            may.condition && { key: 'condition', icon: 'heart', label: 'Condition', words: 'diagnosis problem icd illness', run: add.condition[2] }, may.allergy && { key: 'allergy', icon: 'warning', label: 'Allergy', words: 'reaction', run: add.allergy[2] }, may.vitals && { key: 'vitals', icon: 'vitals', label: 'Vital signs', words: 'blood pressure weight temperature pulse glucose', run: add.vitals[2] },
            may.vaccine && { key: 'vaccine', icon: 'vaccine', label: 'Vaccine', words: 'immunization shot', run: add.vaccine[2] }, may.stay && { key: 'stay', icon: 'swap', label: 'Hospital stay', words: 'emergency admission discharge transition', run: add.stay[2] }, may.pregnancy && member.sex_at_birth !== 'male' && { key: 'pregnancy', icon: 'heart', label: 'Pregnancy', words: 'due date baby', run: add.pregnancy[2] },
          ] },
          { title: 'History', items: [may.history && { key: 'procedure', icon: 'firstAid', label: 'Surgery or procedure', words: 'operation', run: add.procedure[2] }, may.history && { key: 'family', icon: 'group', label: 'Family history', words: 'mother father inherited', run: add.family[2] }, may.history && { key: 'social', icon: 'home', label: 'Social history', words: 'smoking alcohol tobacco work living', run: add.social[2] }] },
          { title: 'Kept elsewhere', items: [
            can('medication.create') && { key: 'medicine', icon: 'pill', label: 'Medicine', words: 'medication drug prescription', to: `${memberAddress(id, 'medicines')}&add=medicine` }, can('lab_result.create') && { key: 'result', icon: 'flask', label: 'Test result', words: 'lab blood outside', to: `${memberAddress(id, 'orders')}&add=result` },
            can('outside_record.create') && { key: 'record', icon: 'upload', label: 'Record from another place', words: 'ccda upload hospital file', to: `${memberAddress(id, 'health', 'outside-records')}&add=record` },
          ] },
        ]}><Button type={askAllergies || followUp ? 'default' : 'primary'} icon={<Icon name="plus" />}>Add</Button></ActionMenu>}
      </PlaceActions>

      {askAllergies ? <Band mark={<Icon name="warning" size={24} />} title={`Ask ${name} about allergies`} actions={<Button type="primary" onClick={() => setAsk({ part: 'allergies', run: add.allergy[2] })}>Add allergies</Button>}>Nobody has written down yet whether there are any.</Band>
        : followUp && <Band mark={<Icon name={due!.look === 'is-late' ? 'late' : 'phone'} size={24} />} title={`Follow up after the ${stayWord(followUp.type)}`} actions={<Link to={`/clinical/hospital-follow-ups/${followUp.id}`}><Button type="primary">Open the follow-up</Button></Link>}>{[followUp.facility, followUp.discharge_date && `left ${formatDate(followUp.discharge_date)}`].filter(Boolean).map(String).join(', ')}{'. '}{due!.look === 'is-late' ? <span className="is-late">{due!.words}.</span> : `Reach ${name} by ${due!.words === 'Today' ? 'today' : due!.words}.`}</Band>}
      {(filled.length > 3 || chosen) && <Chips label="Parts of the health record" items={chips} />}
      {chosen ? <>{card(chosen.key, true)}{chosen.key === 'history' && !c.histories.length && <Nothing title="No history on file" />}{chosen.key === 'pregnancy' && !pregnancies.length && <Nothing title="No pregnancy on file" />}</> : wide ? <div className="mo"><div className="mo-two"><div className="mo-work">{main}</div><aside className="mo-work" aria-label="Medicines and last readings">{side}</aside></div></div> : main}

      {open && <HealthEntry kind={open.kind} id={open.id} onClose={() => setOpen(null)} onChanged={changed} onEdit={(r) => { setOpen(null); setForm({ object: open.kind, record: r }); }} />}
      {form && <RecordForm object={form.object} open record={form.record} onClose={() => setForm(null)} onSaved={saved(() => setForm(null))} />}
      {add.condition[0] && may.condition && <AddProblem memberId={id} release={c.icd10.release} onClose={add.condition[1]} onSaved={saved(add.condition[1])} />}
      {add.allergy[0] && may.allergy && <RecordForm object="allergy" open title="Add allergy" defaults={{ member_id: id, status: 'active' }} onClose={add.allergy[1]} onSaved={saved(add.allergy[1])} />}
      {add.vitals[0] && may.vitals && <RecordForm object="vital_sign" open title="Add vital signs" defaults={{ member_id: id, taken_at: new Date().toISOString() }} onClose={add.vitals[1]} onSaved={saved(add.vitals[1])} />}
      {(vaccine || (add.vaccine[0] && may.vaccine)) && <ImmunizationDrawer key={vaccine?.id ?? 'new'} member={member} record={vaccine ?? undefined} onClose={() => (vaccine ? setVaccine(null) : add.vaccine[1]())} onSaved={saved(() => (vaccine ? setVaccine(null) : add.vaccine[1]()))} />}
      {add.stay[0] && may.stay && <RecordForm object="transition_event" open title="Record a hospital stay" defaults={{ member_id: id, learned_on: today }} onClose={add.stay[1]} onSaved={saved(add.stay[1])} />}
      {add.pregnancy[0] && may.pregnancy && <RecordForm object="pregnancy" open title="Record a pregnancy" defaults={{ member_id: id }} onClose={add.pregnancy[1]} onSaved={(r) => navigate(`/clinical/pregnancies/${r.id}`)} />}
      {HISTORIES.map((k) => add[k][0] && may.history && <HistoryDialog key={k} kind={k} memberId={id} onClose={add[k][1]} onSaved={saved(add[k][1])} />)}
      {history && <HistoryDialog {...history} memberId={id} onClose={() => setHistory(null)} onSaved={saved(() => setHistory(null))} />}
      {ask && <AnswerDialog kind={ask.part} memberId={id} said={ask.part === 'allergies' ? undefined : c.none[ask.part]} onAdd={ask.run} onClose={() => setAsk(null)} onDone={saved(() => setAsk(null))} />}
    </div>
  );
}
