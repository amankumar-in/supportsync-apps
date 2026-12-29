// The cards of a member's health record: allergies, conditions, stays, vaccines and histories, each with its newest or most pressing entry first. A row opens the entry. Precedents: the
// chart of athenaOne and the storyboard of Epic for what stands in which card; the rows and states are the product's own (ui/Cards.tsx).
import { App, Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, dueWords, formatDate, formatPhone } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { RecordForm } from '../../../platform/RecordForm';
import { Icon } from '../../../ui/Icon';
import { Rows, type RowItem } from '../../../ui/Cards';
import { MoreActions, Panel, Status } from '../../../ui/Page';
import { STATE, useReports } from '../../immunizations/data';
import { SharingDialog } from '../../immunizations/Sharing';
import { errorText, type ChartView } from '../api';
import { line, Mark, Newest, Past, Quiet, useHealthChanged } from './kit';
import { AnswerDialog, HealthEntry, noneWords } from './HealthEntry';

export interface CardProps { chart: ChartView; /** Its rows are not cut: the card is the only one on the page. */ whole?: boolean; onOpen: (r: RecordRow) => void; onAdd?: () => void }
const day = (v: unknown) => (v ? String(v).slice(0, 10) : '');

/** Allergies stand first on every record. "None" is an answer with a name and a day; an empty card would say nothing. */
export function Allergies({ chart, whole, onOpen, onAdd, onNone }: CardProps & { onNone?: () => void }) {
  const { personName } = useMeta(); const a = chart.allergies;
  return (
    <Panel title="Allergies" count={a.list.length || undefined} extra={onAdd && <Quiet onClick={onAdd}>Add allergy</Quiet>}>
      {a.list.length > 0 ? <Newest label="Allergies" whole={whole} first={8} items={a.list.map((r) => ({ key: r.id, icon: 'warning', tone: ['severe', 'life_threatening'].includes(String(r.severity)) ? 'warn' : 'none', title: String(r.allergen ?? ''), note: line(String(r.reaction ?? '') || 'Reaction not recorded', r.onset_date && `since ${formatDate(r.onset_date)}`), end: <Mark list="allergy_severity" value={r.severity === 'unknown' ? null : r.severity} tone={r.severity === 'life_threatening' ? 'bad' : r.severity === 'severe' ? 'warn' : 'none'} />, onClick: () => onOpen(r) }))} />
        : <div className="mhl-said"><p>{a.noKnownAllergies ? <><b>No known allergies</b>{a.reviewed && <small>{a.reviewed.by ? `Recorded by ${personName(a.reviewed.by)}, ` : 'Recorded '}{formatDate(a.reviewed.on)}</small>}</> : <><b>Not asked yet</b><small>A care manager or a clinician can ask and write it down.</small></>}</p>{onNone && <Button onClick={onNone}>{a.noKnownAllergies ? 'Edit' : 'Add'}</Button>}</div>}
      {a.byHand && <p className="mhl-more">{a.byHand}</p>}
    </Panel>
  );
}

/** Conditions in words, the main one first, the code after them. What is over stands behind one line. */
export function Conditions({ chart, whole, onOpen, onAdd, onChanged }: CardProps & { onChanged: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const may = can('diagnosis.edit'); const { active, resolved } = chart.problems; const main = active.find((p) => p.is_primary);
  const set = async (r: RecordRow, patch: Record<string, unknown>, done: string) => { try { await api(`/api/o/diagnosis/${r.id}`, { method: 'PATCH', json: patch }); void message.success(done); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  const row = (r: RecordRow, over?: boolean): RowItem => ({
    key: r.id, icon: 'heart', tone: over ? 'none' : r === main ? 'coral' : 'none',
    title: <span className="mhl-name">{String(r.description ?? '')}{r === main && <Status tone="info">Main condition</Status>}{Boolean(r.sensitive) && <Status tone="none">Restricted</Status>}{r.kind === 'social_need' && <Status tone="none">Social need</Status>}</span>,
    note: line(r.code as string | null, over ? r.resolved_date && `ended ${formatDate(r.resolved_date)}` : (r.onset_date || r.diagnosed_on) && `since ${formatDate(r.onset_date ?? r.diagnosed_on)}`, over && r.status !== 'resolved' && <Mark list="diagnosis_status" value={r.status} />),
    onClick: () => onOpen(r),
    actions: may ? <MoreActions label={`Actions for ${String(r.description ?? 'this condition')}`} items={over ? (r.status === 'entered_in_error' ? [] : [{ key: 'back', label: 'Mark active again', onClick: () => void set(r, { status: 'active', resolved_date: null }, 'Condition active again') }]) : [...(r === main ? [] : [{ key: 'main', label: 'Make the main condition', onClick: () => void set(r, { is_primary: true }, 'Main condition changed') }]), { key: 'over', label: 'Mark resolved', onClick: () => void set(r, { status: 'resolved', resolved_date: agencyToday() }, 'Condition resolved') }]} /> : undefined,
  });
  return (
    <Panel title="Conditions" count={active.length || undefined} extra={onAdd && <Quiet onClick={onAdd}>Add condition</Quiet>}>
      {active.length > 0 ? <Newest label="Conditions" whole={whole} items={[...(main ? [main] : []), ...active.filter((p) => p !== main)].map((r) => row(r))} /> : <p className="mhl-none">No conditions now</p>}
      <Past label="Conditions that are over" words={`${resolved.length} no longer active`} items={resolved.map((r) => row(r, true))} />
    </Panel>
  );
}

const open = (t: RecordRow) => Boolean(t.follow_up_due) && !t.follow_up_done_on && t.status !== 'closed';
/** The last stay that still waits for its follow-up: what is due after it is what counts now. An older one keeps its word in the list. */
export const stayDue = (chart: ChartView): RecordRow | null => chart.transitions.filter(open).sort((a, b) => day(b.follow_up_due).localeCompare(day(a.follow_up_due)))[0] ?? null;

/** Hospital and other stays. The one whose follow-up is due stands on the tint. */
export function Stays({ chart, whole, onAdd }: Omit<CardProps, 'onOpen'>) {
  const { option } = useMeta(); const today = agencyToday(); const due = stayDue(chart); const rows = [...(due ? [due] : []), ...chart.transitions.filter((t) => t !== due)];
  return (
    <Panel title="Hospital stays" count={rows.length || undefined} extra={onAdd && <Quiet onClick={onAdd}>Record a stay</Quiet>}>
      <Newest label="Hospital stays" whole={whole} items={rows.map((r) => {
        const w = open(r) ? dueWords(day(r.follow_up_due), today, true) : null;
        return { key: r.id, day: day(r.discharge_date) || day(r.admit_date) || undefined, icon: 'swap', past: r !== due, next: r === due, to: `/clinical/hospital-follow-ups/${r.id}`,
          title: <span className="mhl-name">{option('transition_type', r.type)?.label ?? String(r.type ?? '')}{Boolean(r.readmission) && <Status tone="bad">Again within 30 days</Status>}</span>,
          note: line(r.facility as string | null, r.discharge_date ? `${r.admit_date && day(r.admit_date) !== day(r.discharge_date) ? `${formatDate(r.admit_date)} to ` : ''}${formatDate(r.discharge_date)}` : r.admit_date ? `Since ${formatDate(r.admit_date)}` : null, r.reason as string | null),
          end: r.follow_up_done_on ? <Status tone="good">Followed up</Status> : w ? (w.look === 'is-late' ? `Follow-up late` : `Follow up by ${w.words === 'Today' ? 'today' : w.words}`) : undefined, late: w?.look === 'is-late' };
      })} />
    </Panel>
  );
}

/** A dose that is due: nothing for the same vaccine was given on or after that day. */
const dueOn = (r: RecordRow, all: RecordRow[]) => { const on = day(r.next_due); if (!on) return r.status === 'due' ? '9' : null; const same = all.some((x) => x !== r && ['given', 'reported'].includes(String(x.status)) && (x.cvx_code && r.cvx_code ? x.cvx_code === r.cvx_code : x.vaccine === r.vaccine) && day(x.given_on) > day(r.given_on)); return same ? null : on; };

/** Vaccines, the next one due first, how each stands with the state registry, and the member's choice about sharing them. */
export function Vaccines({ chart, member, whole, onOpen, onAdd }: CardProps & { member: RecordRow }) {
  const { can, option } = useMeta(); const { data } = useReports({ member_id: String(member.id) }, can('immunization.view')); const [asking, setAsking] = useState(false); const today = agencyToday();
  const by = new Map((data?.reports ?? []).map((r) => [r.id, r])); const all = chart.immunizations; const rows = all.map((r) => ({ r, due: r.status === 'declined' ? null : dueOn(r, all) })).sort((a, b) => (a.due ?? 'z').localeCompare(b.due ?? 'z')); const next = rows[0]?.due ? rows[0].r : null;
  const TONE = { needs: 'warn', ready: 'info', rejected: 'bad', warning: 'warn', accepted: 'good' } as const;
  return (
    <Panel title="Vaccines" count={all.length || undefined} extra={onAdd && <Quiet onClick={onAdd}>Add vaccine</Quiet>}>
      <Newest label="Vaccines" whole={whole} items={rows.map(({ r, due }) => {
        const report = data?.on ? by.get(r.id) : undefined; const w = due && due !== '9' ? dueWords(due, today, true) : null;
        return { key: r.id, icon: 'vaccine', tone: r === next ? 'coral' : r.status === 'declined' ? 'warn' : 'none', next: r === next, title: String(r.vaccine ?? ''), onClick: () => onOpen(r),
          note: line(r.status === 'declined' ? `Declined${r.given_on ? ` ${formatDate(r.given_on)}` : ''}${r.decline_reason ? `: ${String(r.decline_reason)}` : ''}` : r.given_on ? `Given ${formatDate(r.given_on)}` : r.status === 'due' ? 'Not given yet' : 'Day not known', r.dose_number && `dose ${String(r.dose_number)}`, r.lot_number && `lot ${String(r.lot_number)}`),
          end: due === '9' ? 'Due' : w ? (w.look === 'is-late' ? `Next was due ${formatDate(due)}` : `Next ${w.words === 'Today' ? 'today' : w.words}`) : undefined, late: w?.look === 'is-late',
          actions: report ? <Link to={`/clinical/immunization-registry?tab=${report.state}`} title="State registry"><Status tone={TONE[report.state]}>{STATE[report.state][0]}</Status></Link> : undefined };
      })} />
      {data?.on && <div className="mhl-said"><p><b>State vaccine registry</b><small>{member.registry_sharing ? `${option('registry_sharing', member.registry_sharing)?.label}, told ${formatDate(member.registry_asked_on)}` : 'Nobody has recorded yet whether other clinicians may see these vaccines.'}</small></p>{can('member.edit') && <Button onClick={() => setAsking(true)}>{member.registry_sharing ? 'Change' : 'Record the choice'}</Button>}</div>}
      {asking && <SharingDialog memberId={String(member.id)} initial={{ choice: member.registry_sharing as string | null, told_on: member.registry_asked_on as string | null }} onClose={() => setAsking(false)} />}
    </Panel>
  );
}

/** What the member takes, in short: the names and how often. The whole list is a place of its own. */
export function MedicinesShort({ chart, memberId }: { chart: ChartView; memberId: string }) {
  const { active, none } = chart.medications; const to = memberAddress(memberId, 'medicines'); const { can } = useMeta(); const changed = useHealthChanged();
  // Asked and answered here, where the person is: the Medicines page is for refills, doses and the history.
  const [ask, setAsk] = useState(false); const [adding, setAdding] = useState(false); const [open, setOpen] = useState<string | null>(null); const [edit, setEdit] = useState<RecordRow | null>(null);
  const may = can('medication.create'); const reviews = can('medication_reconciliation.create') && !active.length; const unasked = !active.length && !none;
  const saved = (close: () => void) => () => { close(); changed(); };
  return (
    <Panel title={<Link className="mhl-title" to={to}>Medicines<Icon name="right" size={16} /></Link>} count={active.length || undefined} extra={(may || reviews) && <Quiet onClick={reviews ? () => setAsk(true) : () => setAdding(true)}>{!unasked && !active.length ? 'Edit' : 'Add'}</Quiet>}>
      {active.length > 0 ? <Rows label="Medicines" items={active.slice(0, 8).map((m) => ({ key: m.id, title: String(m.name ?? ''), note: <span className={m.allergy_warning ? 'mhl-bad' : undefined}>{m.allergy_warning ? 'Allergy' : [m.dose, m.frequency].filter(Boolean).map(String).join(', ') || 'Dose not recorded'}</span>, onClick: () => setOpen(m.id) }))} />
        : none ? <p className="mhl-none"><span className="mhl-answer">{noneWords('medications')}</span>{none.by}, {formatDate(none.on)}</p> : <p className="mhl-none">Not asked yet</p>}
      {active.length > 8 && <Link className="mb-all" to={to}>All {active.length} medicines</Link>}
      {ask && <AnswerDialog kind="medications" memberId={memberId} onAdd={may ? () => setAdding(true) : undefined} onClose={() => setAsk(false)} onDone={saved(() => setAsk(false))} />}
      {adding && <RecordForm object="medication" open title="Add medicine" defaults={{ member_id: memberId, status: 'active' }} onClose={() => setAdding(false)} onSaved={saved(() => setAdding(false))} />}
      {open && <HealthEntry kind="medication" id={open} onClose={() => setOpen(null)} onChanged={changed} onEdit={(r) => { setOpen(null); setEdit(r); }} />}
      {edit && <RecordForm object="medication" open record={edit} onClose={() => setEdit(null)} onSaved={saved(() => setEdit(null))} />}
    </Panel>
  );
}

/** Pregnancies: the one that is open first. */
export function Pregnancies({ rows }: { rows: RecordRow[] }) {
  const { option } = useMeta();
  return <Panel title="Pregnancy"><Newest label="Pregnancies" items={rows.map((r): RowItem => ({ key: r.id, icon: 'heart', tone: r.ended_on || r.status === 'closed' ? 'none' : 'coral', to: `/clinical/pregnancies/${r.id}`, title: r.ended_on ? option('pregnancy_outcome', r.outcome)?.label ?? 'Pregnancy ended' : r.due_date ? `Due ${formatDate(r.due_date)}` : 'Pregnant', note: line(r.ended_on && formatDate(r.ended_on), r.provider_name as string | null, r.provider_phone && formatPhone(r.provider_phone as string)), end: <Mark list="transition_status" value={r.status} /> }))} /></Panel>;
}

export type HistoryKind = 'procedure' | 'family' | 'social';
export const HISTORY: Record<HistoryKind, { title: string; add: string; icon: 'firstAid' | 'group' | 'home' }> = { procedure: { title: 'Surgeries and procedures', add: 'Add procedure', icon: 'firstAid' }, family: { title: 'Family history', add: 'Add family history', icon: 'group' }, social: { title: 'Social history', add: 'Add social history', icon: 'home' } };
/** Surgeries, what runs in the family, and how the person lives. */
export function History({ kind, rows, whole, onOpen, onAdd }: { kind: HistoryKind; rows: RecordRow[]; whole?: boolean; onOpen?: (r: RecordRow) => void; onAdd?: () => void }) {
  const { option } = useMeta(); const word = (list: string, v: unknown): string | null => (v ? option(list, v)?.label ?? String(v) : null); const h = HISTORY[kind];
  const about = (r: RecordRow): ReactNode => (kind === 'procedure' ? line(r.happened_on ? formatDate(r.happened_on) : (r.happened_text as string | null), r.provider as string | null, r.facility as string | null, r.detail as string | null)
    : kind === 'family' ? line(word('family_relationship', r.relationship), r.age_at_onset != null && `from age ${String(r.age_at_onset)}`, r.deceased === true ? 'died' : r.deceased === false ? 'living' : null, r.detail as string | null) : line(r.detail as string | null, `as of ${formatDate(r.happened_on ?? r.updated_at)}`));
  return <Panel title={h.title} extra={onAdd && <Quiet onClick={onAdd}>Add</Quiet>}><Newest label={h.title} whole={whole} items={rows.map((r) => ({ key: r.id, icon: h.icon, tone: 'none', title: <span className="mhl-name">{String(r.name ?? '')}{Boolean(r.sensitive) && <Status tone="none">Restricted</Status>}</span>, note: about(r), end: kind === 'social' ? word('social_history_status', r.status) ?? undefined : undefined, onClick: onOpen && (() => onOpen(r)) }))} /></Panel>;
}
