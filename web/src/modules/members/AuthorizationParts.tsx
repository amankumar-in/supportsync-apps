// The cards of a member's Authorization place (design/member-pages, authorization): what is left and until when, the steps to its end, what used the units, the facts of the authorization and the
// plan's forms. Precedents: prior-authorization worklists in practice management systems (status, clock, next action), CoverMyMeds (one request, its state and what is left).
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { agencyToday, count, formatDate } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { Status, type Situation, type Tone } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { getOptions, STATUS, type FormOption } from '../planforms/api';
import { PlanFormsPlace } from '../planforms/PlanFormsPlace';
import { STATE, useAuthorization } from './AuthorizationHead';
import { Warnings } from './Warnings';

const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const between = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
// A date never breaks over two lines.
const whole = (v: string) => formatDate(v).replace(/ /g, '\u00a0');
const short = (v: string, today: string) => (v.slice(0, 4) === today.slice(0, 4) ? whole(v).replace(/,\u00a0\d{4}$/, '') : whole(v));
export const GIVEN = ['approved', 'partial', 'expired'];

/** What is left and until when, as the large figure, with how fast it goes. */
export function Summary({ a, called }: { a: RecordRow; called: string }) {
  const { option } = useMeta(); const q = useAuthorization(a.id); const u = q.data; const today = agencyToday(); const phone = useSize() === 'phone'; const status = String(a.status); const given = GIVEN.includes(status);
  const start = day(a.start_date); const end = day(a.end_date); const approved = u?.units.approved ?? null; const used = u?.units.used ?? 0; const booked = u?.units.booked ?? 0; const left = u?.units.left ?? null;
  const gone = start && end ? Math.max(0, Math.min(between(start, end), between(start, today))) : null; const all = start && end ? between(start, end) : null;
  const state = u ? STATE[u.state] : undefined; const word = !u || u.state === 'active' ? option('auth_status', status)?.label ?? status : state?.label ?? u.state;
  const tone: Tone = !u ? 'none' : u.state === 'active' ? 'good' : ((state?.tone as Tone | undefined) ?? 'none');
  // The pace is told once a month has passed: before that it says nothing.
  const projected = given && approved !== null && used > 0 && gone !== null && gone >= 30 && all && today <= end! ? Math.round((used / gone) * all) : null;
  const losing = projected !== null && projected < approved!;
  const pace = losing ? `At this pace about ${projected} of the ${approved} are used by ${short(end!, today)}, and ${approved! - projected!} are lost.`
    : u?.runs_out && end && u.runs_out < end && u.state !== 'used_up' ? `At this pace they last until about ${short(u.runs_out, today)}.` : null;
  const months = (() => {
    if (!u?.services.length) return [];
    const sum = new Map<string, number>(); for (const s of u.services) sum.set(s.on.slice(0, 7), (sum.get(s.on.slice(0, 7)) ?? 0) + Number(s.units));
    const first = (start ?? [...sum.keys()].sort()[0]!).slice(0, 7); const last = (end && end < today ? end : today).slice(0, 7); const out: Array<{ key: string; name: string; units: number }> = [];
    for (let m = first; m <= last && out.length < 36; m = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1)).toISOString().slice(0, 7)) out.push({ key: m, name: formatDate(`${m}-01`).slice(0, 3), units: sum.get(m) ?? 0 });
    return out.slice(-6);
  })();
  const top = Math.max(1, ...months.map((m) => m.units));
  const until = given && end ? ` until ${short(end, today)}` : ''; const figure = given && left !== null ? Math.max(0, left) : given && u && approved === null ? used : null;
  const limits = u ? [u.limits.day !== null && `${u.limits.day} a day`, u.limits.week !== null && `${u.limits.week} a week`, u.limits.month !== null && `${u.limits.month} a month`].filter(Boolean).join(', ') : '';
  const warnings: Situation[] = u ? [
    ...(u.coverage_ended_on ? [{ tone: 'warn' as const, title: `The coverage behind it ended ${formatDate(u.coverage_ended_on)}`, why: `Check what covers ${called} now.`, action: <Link to={memberAddress(String(a.member_id), 'coverage')}><Button size="small">Open coverage</Button></Link> }] : []),
    ...u.overlaps.map((o): Situation => ({ tone: 'warn', title: 'Another authorization for the same service overlaps', action: <Link to={`/o/authorization/${o.id}`}><Button size="small">Open it</Button></Link> })),
    ...(u.flags.length ? [{ tone: 'warn' as const, title: `${count(u.flags.length, 'service')} could go on this authorization`, action: <Link to={`/o/authorization/${a.id}`}><Button size="small">Link {u.flags.length === 1 ? 'it' : 'them'}</Button></Link> }] : []),
  ] : [];
  return (
    <>
      <Warnings of={warnings} />
      <section className="pg-panel am-sum" aria-label="What is left">
        <div className="am-head">
          <h2>{figure !== null ? <><b>{figure}</b> {approved === null ? `${figure === 1 ? 'unit' : 'units'} used` : `${figure === 1 ? 'unit' : 'units'} left`}{!phone && <>{until}{approved !== null && booked ? `, after ${booked} booked` : ''}</>}</> : word}</h2>
          {figure !== null && <Status tone={tone}>{word}</Status>}
        </div>
        {phone && figure !== null && (until || (approved !== null && booked)) ? <p>{[until.trim().replace(/^u/, 'U'), approved !== null && booked ? `${booked} booked` : ''].filter(Boolean).join(', ')}</p> : null}
        {pace && <p className={losing ? 'am-lost' : undefined}>{pace}</p>}
        {!given && a.requested_on ? <p>Asked on {formatDate(day(a.requested_on))}</p> : null}
        {q.error && <p>What is left could not be loaded. <Button type="link" onClick={() => void q.refetch()}>Try again</Button></p>}
        {given && u && (approved !== null || all !== null) && <div className="am-meters">
          <div>
            {approved !== null && <Meter label="Units used" value={`${used} of ${approved}`} part={used / (approved || 1)} booked={booked ? booked / (approved || 1) : 0} note={[booked ? `${booked} booked` : '', limits && `At most ${limits}`].filter(Boolean).join('. ')} good />}
            {all !== null && <Meter label="Time gone" value={`${gone} of ${all} days`} part={all ? gone! / all : 0} />}
            {all !== null && <div className="am-ends"><span>{formatDate(start)}</span><span>{formatDate(end)}</span></div>}
          </div>
          {months.length > 0 && <ul className="am-months" aria-label="Units by month">{months.map((m) => <li key={m.key}><b>{m.units || ''}</b><svg viewBox="0 0 10 100" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y={100 - (m.units / top) * 100} width="10" height={(m.units / top) * 100} /></svg><span>{m.name}</span></li>)}</ul>}
        </div>}
      </section>
    </>
  );
}
function Meter({ label, value, part, booked = 0, note, good }: { label: string; value: string; part: number; booked?: number; note?: string; good?: boolean }) {
  return (
    <div className={good ? 'am-meter is-good' : 'am-meter'}>
      <span><span>{label}</span><b>{value}</b></span>
      <span className="am-track">
        <progress max={100} value={Math.min(100, (part + booked) * 100)} className="am-booked" aria-hidden="true" />
        <progress max={100} value={Math.min(100, part * 100)} aria-label={`${label}: ${value}`} />
      </span>
      {note && <small>{note}</small>}
    </div>
  );
}

/** From the approval to the last day, and where the authorization stands on the way. `lead` is the one thing to do now, when there is one. */
export function BeforeItEnds({ a, lead }: { a: RecordRow | undefined; lead: ReactNode }) {
  const today = agencyToday(); const end = day(a?.end_date); const ask = day(a?.renewal_due); const given = a ? GIVEN.includes(String(a.status)) : false;
  const steps = given && end ? [
    { name: 'Approved', note: a!.decision_on ? short(day(a!.decision_on)!, today) : '', done: true },
    ...(ask ? [{ name: 'Ask to renew', note: `From ${short(ask, today)}`, done: today > end }] : []),
    { name: 'Ends', note: short(end, today), done: today > end },
  ] : [];
  if (!lead && !steps.length) return null;
  // Asking to renew is the step to come until its day.
  const next = steps.findIndex((s) => !s.done); const now = next >= 0 && steps[next]!.name === 'Ask to renew' && ask && today < ask ? -1 : next;
  // The green line ends at today: the stretch that is under way is filled only as far as the days that have passed.
  const dates = [day(a?.decision_on) ?? day(a?.start_date), ...(ask ? [ask] : []), end];
  const part = (i: number) => { const from = dates[i]; const to = dates[i + 1]; if (!steps[i]?.done || !steps[i + 1] || steps[i + 1]!.done || !from || !to) return null; const all = between(from, to); return all > 0 ? Math.max(0, Math.min(100, (between(from, today) / all) * 100)) : null; };
  return (
    <section className="pg-panel am-before" aria-label="Before it ends">
      {lead ?? <><header><h2>{today > end! ? 'It has ended' : 'Before it ends'}</h2></header>{ask && today <= end! && <p>{today < ask ? `Ask for a new period from ${whole(ask)}.` : 'It is time to ask for a new period.'}</p>}</>}
      {steps.length > 0 && <ol>{steps.map((s, i) => <li key={s.name} className={s.done ? (part(i) === null ? 'is-done' : 'is-done is-partway') : i === now ? 'is-now' : undefined} aria-current={i === now ? 'step' : undefined}>{part(i) !== null && <progress max={100} value={part(i)!} aria-hidden="true" />}<i>{s.done && <Icon name="check" size={16} />}</i><b>{s.name}</b><small>{s.note}</small></li>)}</ol>}
    </section>
  );
}

/** What used the units: each service that counted, and the notes that will count once signed. */
export function UsedBy({ a, memberId }: { a: RecordRow; memberId: string }) {
  const { can, option, object, meta } = useMeta(); const q = useAuthorization(a.id); const u = q.data; const today = agencyToday(); const [all, setAll] = useState(false); const phone = useSize() === 'phone';
  const mine = [{ field: 'member_id', op: 'eq' as const, value: memberId }];
  const notes = useRecords('note', { filters: [...mine, { field: 'authorization_id', op: 'eq', value: a.id }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 100 }, can('note.view'));
  const charges = useRecords('service_line', { filters: [...mine, { field: 'authorization_id', op: 'eq', value: a.id }], pageSize: 100 }, can('service_line.view'));
  const byCharge = useRecords('note', { filters: [...mine, { field: 'service_line_id', op: 'is_not_empty' }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 100 }, can('note.view') && Boolean(u?.services.length));
  if (!u) return null;
  const typeList = object('note')?.fields.find((f) => f.key === 'type')?.picklist;
  const kind = (n: RecordRow) => option(typeList, n.type)?.label ?? 'Note';
  const who = (n: RecordRow) => [n.author_id === meta.user.id ? 'You' : String(n._labels?.author_id ?? ''), n.duration_minutes ? `${n.duration_minutes} min` : ''].filter(Boolean).join(', ');
  const open = (notes.data?.records ?? []).filter((n) => n.status === 'draft' && n.billable !== false).map((n) => ({ key: n.id, on: day(n.service_date)!, title: kind(n), sub: 'Counts when you sign the note', warn: true, end: <span className="mb-acts"><Link to={`/o/note/${n.id}`}><Button>Finish note</Button></Link></span> }));
  const counted = u.services.map((s) => {
    const note = (byCharge.data?.records ?? []).find((n) => n.service_line_id === s.id); const charge = charges.data?.records.find((c) => c.id === s.id);
    const title = note ? kind(note) : String(charge?.service_name ?? charge?.description ?? 'Service');
    return { key: s.id, on: s.on.slice(0, 10), title, sub: note ? who(note) : '', warn: false, end: <span>{count(Number(s.units), 'unit')}</span>, to: note ? `/o/note/${note.id}` : undefined };
  });
  // A role that does not open charges gets no units per service: it sees its notes on this authorization, without a figure nobody may show it.
  const signed = can('service_line.view') ? [] : (notes.data?.records ?? []).filter((n) => n.status !== 'draft' && n.status !== 'entered_in_error' && n.status !== 'superseded' && n.billable !== false).map((n) => ({ key: n.id, on: day(n.service_date)!, title: kind(n), sub: who(n), warn: false, end: <span />, to: `/o/note/${n.id}` }));
  const rows = [...open, ...signed, ...counted].sort((x, y) => y.on.localeCompare(x.on));
  if (!rows.length && !u.visits.length) return null;
  return (
    <section className="pg-panel am-used" aria-label="What used them">
      <header><h2>What used them</h2></header>
      <ul>{(all ? rows : rows.slice(0, 5)).map((r) => (
        <li key={r.key}>
          {!phone && <time>{short(r.on, today)}</time>}
          <div>{'to' in r && r.to ? <Link to={r.to}>{r.title}</Link> : <span>{r.title}</span>}{(r.sub || phone) && <small className={r.warn ? 'is-warn' : undefined}>{phone ? [r.sub, short(r.on, today)].filter(Boolean).join(', ') : r.sub}</small>}</div>
          {r.end}
        </li>
      ))}</ul>
      {u.visits.length > 0 && <p>{count(u.visits.length, 'visit')} booked on it</p>}
      {rows.length > 5 && <Button type="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${rows.length}`}</Button>}
    </section>
  );
}

const family = (f: FormOption) => `${f.set}/${f.id.replace(/-(EN|ES|ENES)$/, '')}`;
const INK: Partial<Record<Tone, string>> = { good: 'is-good', warn: 'is-warn', bad: 'is-bad' };
/** The plan's forms for the case, a line each. Everything done with a form is in the list behind "All forms". */
export function FormsCard({ memberId, episodeId }: { memberId: string; episodeId: string }) {
  const phone = useSize() === 'phone'; const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['plan-form-options', memberId, null, episodeId], queryFn: () => getOptions({ memberId, episodeId }) }); const d = q.data;
  const seen = new Set<string>();
  const forms = (d?.forms ?? []).filter((f) => { const now = f.versions.some((v) => !['superseded', 'cancelled'].includes(v.status)); const k = family(f); if (seen.has(k) || (!now && (f.refusal || f.requirement !== 'required' || f.kind === 'discontinuation'))) return false; seen.add(k); return true; });
  const lines = [
    ...forms.map((f) => {
      const v = f.versions.find((x) => !['superseded', 'cancelled'].includes(x.status)); const s = v ? STATUS[v.status] : undefined;
      // A form past its day that has not gone out says so, in red.
      const late = Boolean(f.due && f.due.slice(0, 10) < agencyToday() && (!v || (!v.sentAt && ['draft', 'in_progress', 'ready', 'not_started'].includes(v.status))));
      const words = late ? `Late. ${v ? s?.label ?? v.status : 'Not started'}, was due ${formatDate(f.due)}` : !v ? (f.due ? `Not started, due ${formatDate(f.due)}` : 'Not started') : [s?.label ?? v.status, v.status === 'sent' && v.sentAt ? formatDate(v.sentAt) : ''].filter(Boolean).join(' ');
      return { key: f.id, title: f.title, words, ink: late ? 'is-bad' : v ? INK[(s?.tone as Tone) ?? 'none'] : undefined, to: v ? `/plan-forms/${v.id}` : undefined };
    }),
    ...(d?.hand?.forms ?? []).filter((f) => !['superseded', 'cancelled'].includes(f.status)).map((f) => ({ key: f.id, title: f.title, words: STATUS[f.status]?.label ?? f.status, ink: INK[(STATUS[f.status]?.tone as Tone) ?? 'none'], to: `/plan-forms/${f.id}` })),
  ];
  const title = d?.plan ? `${d.plan}’s forms` : 'Forms of the health plan';
  const body = (words: { title: string; words: string; ink?: string }) => <><Icon name="file" size={20} /><span><b>{words.title}</b><small className={words.ink}>{words.words}</small></span><Icon name="right" /></>;
  return (
    <section className="pg-panel am-forms" aria-label={title}>
      <header><h2>{title}</h2></header>
      {q.error && <p>Plan forms did not load. <Button type="link" onClick={() => void q.refetch()}>Try again</Button></p>}
      <ul>{lines.map((l) => <li key={l.key}>{l.to ? <Link to={l.to}>{body(l)}</Link> : <button type="button" onClick={() => setOpen(true)}>{body(l)}</button>}</li>)}</ul>
      <Button type="link" onClick={() => setOpen(true)}>All forms</Button>
      {open && <Drawer open placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 640} title={title} onClose={() => setOpen(false)}><PlanFormsPlace memberId={memberId} episodeId={episodeId} /></Drawer>}
    </section>
  );
}
