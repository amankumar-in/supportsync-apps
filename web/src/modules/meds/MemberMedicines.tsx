// The medicines of a member, one place of their page: what they take now with the dose in words, what is due (an injection, going through the list after a hospital stay), what was stopped,
// their prescriptions and pharmacy, and, where the agency gives medication, the doses by day. It stands for everybody who may see medicines, with that feature or without it.
// Precedents: the medication list of Epic and athenaOne (name, directions, what for, by whom; the interaction and the reason beside it).
import { App, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAsked } from '../../lib/asked';
import { agencyToday, dueWords, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { PlaceActions } from '../../platform/Places';
import { RecordForm } from '../../platform/RecordForm';
import { Band, Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Panel, Status } from '../../ui/Page';
import { cPost, errorText, useChart, type ChartView } from '../clinical/api';
import { HealthEntry, NoneDialog, StopMedication } from '../clinical/chart/HealthEntry';
import { ADHERENCE, calledOf, line, Past, Quiet, stayWord, useHealthChanged } from '../clinical/chart/kit';
import { ReconcileModal } from '../clinical/chart/Reconcile';
import { Term } from '../help/PlaceHelp';
import { MemberRx } from '../rx/MemberRx';
import { DoseMonth } from './DoseMonth';
import { MedOrderDrawer } from './MedOrderDrawer';

const STAYS = ['hospital_admission', 'psychiatric_admission', 'snf', 'residential_treatment', 'ed_visit'];
const day = (v: unknown) => String(v ?? '').slice(0, 10);
/** The last stay after which nobody has gone through the medicines yet. Going through the list later than a stay answers for that stay too. */
const stayToCheck = (c: ChartView) => c.transitions.filter((t) => STAYS.includes(String(t.type)) && t.discharge_date && !t.medication_reconciliation_id && !t.licensed_med_review_on && t.status !== 'closed' && !c.medications.active.some((m) => day(m.last_verified_on) > day(t.discharge_date))).sort((a, b) => day(b.discharge_date).localeCompare(day(a.discharge_date)))[0] ?? null;
const howOften = (r: RecordRow) => [r.dose, r.frequency, r.as_needed && !/needed|prn/i.test(String(r.frequency ?? '')) ? 'as needed' : null].filter(Boolean).map(String).join(', ');

export function MemberMedicines({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const id = String(member.id); const name = calledOf(member); const sees = can('medication.view'); const chart = useChart(sees ? id : undefined); const changed = useHealthChanged(); const [adding, closeAdd, openAdd] = useAsked('medicine');
  const [open, setOpen] = useState<string | null>(null); const [edit, setEdit] = useState<RecordRow | null>(null); const [stopping, setStopping] = useState<RecordRow | null>(null); const [review, setReview] = useState<RecordRow | null>(null); const [none, setNone] = useState(false); const [ordering, setOrdering] = useState<{ from?: string } | null>(null); const [busy, setBusy] = useState(false);
  const gives = can('feature.medications'); const orders = gives && can('med_order.create'); const reviews = can('medication_reconciliation.create'); const may = can('medication.create');
  const c = chart.data; const today = agencyToday();
  const start = async (stay?: RecordRow) => { setBusy(true); try { setReview((await cPost<{ reconciliation: RecordRow }>('/medication-reconciliations', { memberId: id, ...(stay ? { transitionEventId: stay.id } : {}) })).reconciliation); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const active = c?.medications.active ?? []; const stopped = c?.medications.stopped ?? []; const said = c?.medications.none ?? null; const stay = c ? stayToCheck(c) : null; const unasked = Boolean(c) && !active.length && !said;
  const toCheck = stay && active.length > 0 ? stay : null; const band = c && reviews && toCheck ? 'check' : c && unasked && may ? 'ask' : null;
  const menu = [
    ...(reviews && active.length > 0 && !toCheck ? [{ key: 'check', label: 'Go through the list', onClick: () => void start() }] : []), ...(reviews && !active.length && !band ? [{ key: 'none', label: 'Takes no medicine', onClick: () => setNone(true) }] : []),
    ...(orders ? [{ key: 'order', label: 'New medication order', onClick: () => setOrdering({}) }] : []), ...(gives ? [{ key: 'pass', label: <Link to={`/medications?member=${id}`}>Medication pass</Link> }] : []), ...(can('feature.prescribing') ? [{ key: 'rx', label: <Link to="/prescriptions">Prescriptions of all members</Link> }] : []),
  ];

  const row = (r: RecordRow, over?: boolean): RowItem => {
    const shot = !over && r.long_acting && r.injection_next_on ? day(r.injection_next_on) : null; const w = shot ? dueWords(shot, today, true) : null; const soon = Boolean(shot && (Date.parse(shot) - Date.parse(today)) / 86_400_000 <= 7);
    const actions = over ? [] : [...(orders ? [{ key: 'o', label: 'New medication order', onClick: () => setOrdering({ from: r.id }) }] : []), ...(can('medication.edit') ? [{ key: 'c', label: 'Change dose or details', onClick: () => setEdit(r) }, { key: 's', label: 'Stop medicine', onClick: () => setStopping(r) }] : [])];
    return {
      key: r.id, icon: r.allergy_warning ? 'warning' : r.long_acting ? 'vaccine' : 'pill', tone: over ? 'none' : r.allergy_warning ? 'warn' : 'coral', next: soon, onClick: () => setOpen(r.id),
      title: <span className="mhl-name">{String(r.name ?? '')}{r.status === 'on_hold' && <Status tone="warn">On hold</Status>}{Boolean(r.allergy_warning) && <Status tone="bad">Allergy on the chart</Status>}{!r.allergy_warning && Boolean(r.override_reason) && <Status tone="warn">Entered despite a warning</Status>}{Boolean(r.controlled) && <Status tone="none">Controlled</Status>}{r.obtained === 'otc' && <Status tone="none">Bought without prescription</Status>}{Boolean(r.sensitive) && <Status tone="none">Restricted</Status>}</span>,
      note: over ? line(howOften(r), r.stop_reason && `Stopped: ${String(r.stop_reason)}`) : line(howOften(r) || 'Dose not recorded', r.indication && `for ${String(r.indication)}`, r.prescriber ? `from ${String(r.prescriber)}` : r.obtained !== 'otc' && 'prescriber not recorded'),
      end: over ? formatDate(r.stop_date) : w ? (w.look === 'is-late' ? `Injection was due ${formatDate(shot)}` : `Injection ${w.words === 'Today' ? 'today' : w.words}`) : ADHERENCE[String(r.adherence)] ? <Status tone="warn">{ADHERENCE[String(r.adherence)]}</Status> : undefined, late: w?.look === 'is-late',
      actions: actions.length ? <MoreActions label={`Actions for ${String(r.name ?? 'this medicine')}`} items={actions} /> : undefined,
    };
  };
  const sorted = [...active].sort((a, b) => Number(Boolean(b.allergy_warning)) - Number(Boolean(a.allergy_warning)) || (day(a.injection_next_on) || 'z').localeCompare(day(b.injection_next_on) || 'z')); const checked = active.map((m) => day(m.last_verified_on)).filter(Boolean).sort().at(-1);
  const left = (r: RecordRow) => `${name} left ${String(r.facility || 'the hospital')} on ${formatDate(r.discharge_date).replace(`, ${today.slice(0, 4)}`, '')}.`;
  return (
    <div className="mhl">
      <PlaceActions><MoreActions label="More for the medicines" items={menu} />{may && band !== 'ask' && <Button type={band ? 'default' : 'primary'} icon={<Icon name="plus" />} onClick={openAdd}>Add medicine</Button>}</PlaceActions>
      {sees && (chart.error && !c ? <Nothing title="The medicines could not be loaded" action={<Button onClick={() => void chart.refetch()}>Try again</Button>}>{errorText(chart.error)}</Nothing> : !c ? <Skeleton active paragraph={{ rows: 8 }} /> : <>
        {band === 'check' ? <Band mark={<Icon name="swap" size={24} />} title={`Go through the medicines after the ${stayWord(toCheck!.type)}`} actions={<Button type="primary" loading={busy} onClick={() => void start(toCheck!)}>Go through the list</Button>}>{left(toCheck!)} Compare what they take now with the papers they brought home.</Band>
          : band === 'ask' ? <Band mark={<Icon name="pill" size={24} />} title={`Ask ${name} what they take`} actions={<>{reviews && <Button onClick={() => setNone(true)}>Takes no medicine</Button>}<Button type="primary" onClick={openAdd}>Add medicine</Button></>}>{stay ? `${left(stay)} ` : ''}Nobody has written down any medicine yet. Things bought without a prescription count too.</Band>
            : toCheck && <Band calm mark={<Icon name="swap" size={24} />} title={`The list is not checked since the ${stayWord(toCheck.type)}`}>{left(toCheck)} A care manager or a clinician goes through it with {name}.</Band>}
        {(active.length > 0 || said || !band) && <Panel title="Takes now" count={active.length || undefined} extra={reviews && active.length > 0 && band !== 'check' ? <Quiet onClick={() => void start()}>Go through the list</Quiet> : undefined}>
          {active.length > 0 ? <>
            <p className="mhl-more is-first">{checked ? <><Term of="reconcile">Gone through</Term> on {formatDate(checked)}</> : <>Nobody has <Term of="reconcile">gone through the list</Term> yet</>}</p>
            <Rows label="Takes now" items={sorted.map((r) => row(r))} />
          </> : <div className="mhl-said"><p>{said ? <><b>Takes no medicine</b><small>Recorded by {said.by}, {formatDate(said.on)}</small></> : <><b className="is-open">Medicines not recorded</b><small>A care manager or a clinician can ask and write them down.</small></>}</p>{reviews && said && <Button onClick={() => setNone(true)}>Asked again, still none</Button>}</div>}
          <Past label="Stopped medicines" words={`${stopped.length} stopped`} items={stopped.map((r) => row(r, true))} />
        </Panel>}
      </>)}
      {gives && <DoseMonth member={member} onOrder={orders ? () => setOrdering({}) : undefined} />}
      {can('prescription.view') && <MemberRx member={member} medications={active} />}

      {open && <HealthEntry kind="medication" id={open} onClose={() => setOpen(null)} onChanged={changed} onEdit={(r) => { setOpen(null); setEdit(r); }} main={(r) => can('medication.edit') && ['active', 'on_hold'].includes(String(r.status)) && <Button danger onClick={() => { setOpen(null); setStopping(r); }}>Stop medicine</Button>} />}
      {adding && may && <RecordForm object="medication" open title="Add medicine" defaults={{ member_id: id, status: 'active' }} onClose={closeAdd} onSaved={() => { closeAdd(); changed(); }} />}
      {edit && <RecordForm object="medication" open record={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); changed(); }} />}
      {stopping && <StopMedication med={stopping} onClose={() => setStopping(null)} onDone={() => { setStopping(null); changed(); }} />}
      {review && <ReconcileModal reconciliation={review} meds={active} onClose={() => setReview(null)} onDone={() => { setReview(null); changed(); }} />}
      {none && <NoneDialog kind="medications" memberId={id} name={name} onClose={() => setNone(false)} onDone={() => { setNone(false); changed(); }} />}
      {ordering && <MedOrderDrawer member={{ id, name: String(member._name ?? '') }} from={ordering.from} onClose={() => setOrdering(null)} onSaved={(r) => navigate(`/medications/orders/${r.id}`)} />}
    </div>
  );
}
