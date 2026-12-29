// The Authorization place of a member (design/member-pages, authorization): what is left and until when, the one step that is next, what used the units, and at the side the authorization's facts and
// the plan's forms. What the plan needs with the request stands as a list with a button on each line. It reads the server's own view of the open case (modules/casework/authorization.ts); a member without one still sees what is on file, and whether one is needed.
// Precedents: prior-authorization worklists in practice management systems (status, clock, next action), CoverMyMeds (one request, its state and what is left).
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { api } from '../../lib/api';
import { useAsked } from '../../lib/asked';
import { agencyToday, formatDate } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { PlaceActions, useParts } from '../../platform/Places';
import { RecordForm } from '../../platform/RecordForm';
import { Band, Ring, Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Said } from '../../ui/ListBar';
import { Fold, MoreActions, Nothing, Panel, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { AddAuthorizationPanel } from './AddAuthorizationPanel';
import { BeforeItEnds, FormsCard, GIVEN as DECIDED, Summary, UsedBy } from './AuthorizationParts';
import { FormHoldsCard } from '../planforms/FormHoldsCard';
import { useMemberHistory } from '../eligibility/data';
import { coverageIsCurrent } from '../eligibility/shared';
import { authTone, routeWords, useAuthPanel, type NeedItem } from './authorization-data';
import { AuthorizationDialog, type AuthAsk } from './AuthorizationDialogs';
import { AskDialog, AuthorizationMenu } from './AuthorizationHead';
import { PacketDialog } from './AuthorizationPacket';
import { AuthorizationReminders, RenewalNeed, RenewalPath, useRenewal } from './AuthorizationRenewal';
import { useCase } from './case';
import '../../styles/member-money.css';
import '../../styles/member.css';
import '../../styles/authorization-member.css';

/** Dates inside a sentence from the server, shown the way the rest of the screen shows dates. */
const plainDates = (text: string) => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDate(d));
const OPEN = ['draft', 'submitted', 'pended']; const GIVEN = ['approved', 'partial'];
const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
/** Without an open case: the period that covers today, else a request that is out, else the newest one. */
const leading = (rows: RecordRow[], today: string) => rows.find((a) => GIVEN.includes(String(a.status)) && (!a.start_date || day(a.start_date)! <= today) && (!a.end_date || day(a.end_date)! >= today)) ?? rows.find((a) => OPEN.includes(String(a.status))) ?? rows[0];

/** An approval that covers today and still has units: it leads the page, also while a newer request waits. */
const runs = (a: RecordRow, today: string) => GIVEN.includes(String(a.status)) && (!a.start_date || day(a.start_date)! <= today) && (!a.end_date || day(a.end_date)! >= today) && !(Number(a.units_authorized) > 0 && Number(a.units_used ?? 0) >= Number(a.units_authorized));

/** What to do about a line that is not ready yet. The server words it as it will be read once it is done. */
const TODO: Record<string, (called: string) => string> = {
  engaged: (c) => `Record that ${c} agreed to take part`, eligible: () => 'Check that the coverage is active', pof: () => 'Confirm a population of focus', referral_form: () => 'Send the plan’s referral form', exclusion: () => 'Fill in the exclusion screening (Form B)',
  plan_reviewed: (c) => `Review the care plan with ${c}`, care_plan: () => 'Finish the care management plan (Form D)', still_needs: (c) => `Decide whether ${c} still needs the service`,
};

export function AuthorizationCard({ member }: { member: RecordRow }) {
  const { can, option } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const id = String(member.id); const called = String(member.preferred_name || member.first_name || 'the member'); const today = agencyToday();
  const q = useAuthPanel(id, true); const list = useRecords('authorization', { filters: [{ field: 'member_id', op: 'eq', value: id }], sort: [{ field: 'start_date', dir: 'desc' }], pageSize: 50 }); const coverage = useMemberHistory(id).data?.coverage; const ep = useCase(id).data?.episode ?? null;
  const [adding, stopAdding, add] = useAsked('authorization'); const [another, setAnother] = useState(false); const [opened, setOpened] = useState<'send' | 'other' | null>(null); const [ask, setAsk] = useState<AuthAsk | null>(null); const [packet, setPacket] = useState<string | null>(null); const [appeal, setAppeal] = useState(false); const [reminders, setReminders] = useState(false); const [fixing, setFixing] = useState<string | null>(null); const [just, setJust] = useState<string | null>(null);
  const parts = useParts(); const phone = useSize() === 'phone'; const [allFields, setAllFields] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const d = q.data; const caseId = d?.episode?.id; const episode = useRecord('episode', fixing ? caseId : undefined);
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: ['member-authorization', id] }), client.invalidateQueries({ queryKey: ['case', id] }), client.invalidateQueries({ queryKey: ['records', 'authorization'] }), client.invalidateQueries({ queryKey: ['authorizations'] })]); };
  const run = async (work: () => Promise<unknown>, done: string) => { setBusy(true); setProblem(null); try { await work(); void message.success(done); await refresh(); } catch (e) { setProblem(e instanceof Error ? e.message : 'This was not saved.'); } finally { setBusy(false); } };
  const renewing = useRenewal(d, id, refresh);
  const payerNow = (coverage ?? []).filter((c) => coverageIsCurrent(c, today)).sort((x, y) => (x.rank ?? 9) - (y.rank ?? 9))[0];
  const payerId = String(d?.payer?.id ?? payerNow?.payer_id ?? ''); const payerName = String(d?.payer?.name ?? payerNow?.payer_name ?? ''); const forCase = caseId ?? ep?.id ?? null; const caseNumber = String(d?.episode?.number ?? ep?.number ?? ''); const memberName = String(member._name ?? '');
  const defaults = useMemo(() => ({ member_id: id, ...(forCase ? { episode_id: forCase } : {}), ...(payerId ? { payer_id: payerId } : {}) }), [id, forCase, payerId]);
  const labels = useMemo(() => ({ member_id: memberName, ...(caseNumber ? { episode_id: caseNumber } : {}), ...(payerId ? { payer_id: payerName } : {}) }), [memberName, caseNumber, payerId, payerName]);

  if (q.isLoading || list.isLoading) return <Panel><Skeleton active paragraph={{ rows: 5 }} /></Panel>;
  if (q.error || !d) return <Panel><Nothing title="The authorization could not be loaded" action={<Button onClick={() => { void q.refetch(); void list.refetch(); }}>Try again</Button>} /></Panel>;

  const rows = list.data?.records ?? []; const a = d.episode ? d.current : null; const now = (a && rows.find((r) => r.id === a.id)) ?? (d.episode ? undefined : leading(rows, today)); const plan = d.payer?.name ?? payerNow?.payer_name ?? 'the plan'; // An approval that is running comes first; what waits for the plan stands below it.
  const running = now && !DECIDED.includes(String(now.status)) ? rows.find((r) => r.id !== now.id && runs(r, today)) : undefined; const first = running ?? now; const others = rows.filter((r) => r.id !== now?.id && r.id !== running?.id);
  const todo = (i: NeedItem) => TODO[i.key]?.(called) ?? i.label; const items = d.checklist?.items ?? []; const done = items.filter((i) => i.done); const open = items.filter((i) => !i.done); const must = open.filter((i) => !i.optional); const r = d.renewal; const out = a && ['submitted', 'pended'].includes(a.status); const initial = Boolean(d.episode) && !out && d.kind !== 'reauthorization' && d.required !== false; const mayAsk = d.canEdit && (initial || Boolean(r?.draft_id && r.review?.status === 'approved'));
  // The window "Ask the plan": for the open case it records the request, for everything else it adds an authorization.
  // Which of the two it is, is decided when it opens: the answer of the server can come before the window is closed.
  if (adding && !opened) setOpened(mayAsk ? 'send' : 'other'); if (!adding && opened) setOpened(null);
  const asking: AuthAsk | null = ask ?? (opened === 'send' ? 'send' : null); const closeAsk = () => { setAsk(null); if (adding) stopAdding(); };
  /** What puts one line of the list right: a window here, or the place that keeps it. */
  const fixOf = (i: NeedItem, solid?: boolean): ReactNode => {
    const type = solid ? 'primary' as const : 'default' as const; const size = solid ? undefined : 'small' as const; const button = (words: string, onClick: () => void) => <Button type={type} size={size} onClick={onClick}>{words}</Button>; const link = (words: string, to: string) => <Link to={to}><Button type={type} size={size}>{words}</Button></Link>;
    if (i.key === 'engaged') return can('episode.edit') && button('Record the agreement', () => setFixing('engagement_status')); if (i.key === 'pof') return can('episode.edit') && button('Confirm the population', () => setFixing('populations_confirmed'));
    if (i.key === 'eligible') return can('eligibility.run') && link('Check coverage', `${memberAddress(id, 'coverage')}&add=check`); if (i.key === 'still_needs') return null;
    if (i.key === 'plan_reviewed') return can('care_plan.view') && link(i.fix?.path.startsWith('/care-plans/') ? 'Open the care plan' : 'Go to the care plan', i.fix?.path.startsWith('/care-plans/') ? i.fix.path : memberAddress(id, 'care-plan'));
    if (i.tickable && d.canEdit && r?.draft_id) return <Button size={size} loading={busy} onClick={() => void run(() => act('mark_renewal_item', { member_id: id, key: i.key, ready: true }), 'Marked ready')}>Mark ready</Button>;
    if (!i.fix || (i.fix.path.startsWith('/plan-forms') && !can('plan_form.view')) || (i.fix.path.startsWith('/o/payer') && !can('payer.view'))) return null; return link(i.fix.label, i.fix.path);
  };

  const portal = d.payer?.portal && <Button href={d.payer.portal} target="_blank" rel="noreferrer">Open the plan’s website</Button>; const p = d.presumptive; const lapse = r?.lapse;
  const lapsed = lapse ? `It ended ${formatDate(lapse.since)}. ${lapse.notes_after} ${lapse.notes_after === 1 ? 'service was' : 'services were'} recorded since, and ${lapse.charges_held} ${lapse.charges_held === 1 ? 'charge waits' : 'charges wait'} for a new period. ` : '';
  const lead: ReactNode = (() => {
    const mark = (name: Parameters<typeof Icon>[0]['name']) => <Icon name={name} size={24} />;
    if (just) return <Band calm mark={mark('ok')} title={just} actions={<Link to={memberAddress(id)}><Button type="primary">See what comes next</Button></Link>}>{just.startsWith('Approved') ? 'The assessment and the care plan are due from the plan’s decision date.' : undefined}</Band>;
    if (!d.episode) {
      if (now && GIVEN.includes(String(now.status))) return null;
      if (now) return <Band calm mark={mark('seal')} title={`The last request is ${String(option('auth_status', String(now.status))?.label ?? now.status).toLowerCase()}`} actions={<Link to={`/o/authorization/${now.id}`}><Button type="primary">Open it</Button></Link>}>It stands on its own page, where the plan’s answer is recorded.</Band>;
      return <Panel><Nothing sign="seal" title="No authorization on file" action={can('authorization.create') && <Button type="primary" onClick={add}>Add authorization</Button>}>{ep ? `The program of ${called} asks ${plan} only when a service needs permission.` : `${called} has no open case, so nothing has to be asked for now.`}</Nothing></Panel>;
    }
    if (d.required === false && !a) return <Band calm mark={mark('ok')} title={`${plan} asks for no authorization for ECM`}>Services can start without one.</Band>;
    if (a?.status === 'pended') return <Band mark={mark(a.info_late ? 'late' : 'warning')} title={a.info_late ? `The reply to ${plan} is late` : `${plan} asked for more information`} actions={d.canEdit && <><Button onClick={() => setAsk('decision')}>Record the answer</Button><Button type="primary" onClick={() => setAsk('reply')}>Record the reply</Button></>}>{a.info_requested}{a.info_due ? <> <span className={a.info_late ? 'is-late' : undefined}>Reply {a.info_late ? 'was ' : ''}due {formatDate(a.info_due)}.</span></> : null}</Band>;
    if (a?.status === 'submitted') return <Band calm={!a.decision_late} mark={mark(a.decision_late ? 'late' : 'clock')} title={a.decision_late ? `The answer of ${plan} is late` : `${plan} has the request`} actions={d.canEdit && <><Button onClick={() => setAsk('info')}>The plan asked for more</Button><Button type="primary" onClick={() => setAsk('decision')}>Record the answer</Button></>}>{lapsed}{a.decision_due ? (a.decision_late ? `It was due ${formatDate(a.decision_due)}. Call the plan.` : `The plan has to decide by ${formatDate(a.decision_due)}.`) : 'The plan has no last day on file.'}</Band>;
    const renewal = renewing.band({ called, plan, lapsed, onAsk: () => setAsk('send'), portal, fix: must.find((i) => i.key !== 'still_needs'), fixOf, todo, busy }); if (renewal !== undefined) return renewal;
    if (a?.status === 'denied') return <Band mark={mark('error')} title={`${plan} denied the request`} actions={d.canEdit && <>{now && !now.appeal_kind && <Button onClick={() => setAppeal(true)}>Record an appeal</Button>}<Button type="primary" onClick={() => setAsk('send')}>Ask again</Button></>}>{a.denial_reason ? `${a.denial_reason}. ` : ''}The plan sends {called} its notice with the right to appeal.{now?.appeal_kind ? ` ${now.appeal_kind === 'reconsideration' ? 'Reconsideration' : 'Appeal'} due ${formatDate(day(now.appeal_due))}.` : ''}</Band>;
    if (a && GIVEN.includes(a.status)) return null;
    const when = p ? (p.late ? <span className="is-late">The request was due {formatDate(p.request_by)}. </span> : `Due ${formatDate(p.request_by)}. `) : null; const next = must[0];
    if (!next) return <Band mark={mark('send')} title={`Ask ${plan} for the authorization`} actions={d.canEdit && <>{portal}<Button type="primary" onClick={() => setAsk('send')}>Record the request</Button></>}>{when}Everything the plan needs is ready. Send it to the plan, then record it here.</Band>;
    return <Band mark={<Ring on="band" done={done.length} total={done.length + must.length} label="Ready for the request" />} title={`Before you ask ${plan}`} actions={fixOf(next, true)}>{when}{todo(next)}.</Band>;
  })();

  const other = (x: RecordRow): RowItem => ({ key: x.id, icon: 'seal', tone: 'none', to: `/o/authorization/${x.id}`, title: [option('auth_type', String(x.type ?? 'initial'))?.label, x._labels?.program_id].filter(Boolean).join(', ') || String(x.number),
    note: [x.number, x._labels?.payer_id, x.start_date || x.end_date ? `${formatDate(day(x.start_date)) || 'No start date'} to ${formatDate(day(x.end_date)) || 'no end date'}` : x.requested_on ? `Submitted ${formatDate(day(x.requested_on))}` : null, x.denial_reason].filter(Boolean).map(String).join(' · '), end: <Status tone={authTone(String(x.status))}>{option('auth_status', String(x.status))?.label ?? String(x.status)}</Status> });
  const need = (i: NeedItem): RowItem => ({ key: i.key, icon: i.done ? 'check' : i.optional ? 'info' : 'todo', tone: i.done ? 'good' : i.optional ? 'none' : 'warn', title: i.done ? i.label : todo(i), note: i.key === 'still_needs' && !i.done ? 'How the goals stand helps to decide.' : i.detail && plainDates(i.detail), end: i.state === 'out_of_date' ? <Status tone="warn">Out of date</Status> : i.state === 'to_confirm' ? <Status tone="warn">Confirm with plan</Status> : !i.done && i.optional ? <Status tone="none">Optional</Status> : undefined, actions: i.done ? undefined : fixOf(i), next: i === must[0] });
  const more = [
    ...(can('authorization.create') && mayAsk ? [{ key: 'another', label: 'Add another authorization', onClick: () => setAnother(true) }] : []), ...(a && d.canEdit && can('data.export&authorization.export') && can('feature.print') ? [{ key: 'packet', label: 'Make the request packet', onClick: () => setPacket(a.id) }] : []), ...(r && can('setup.agency') ? [{ key: 'days', label: 'Reminders before the end', onClick: () => setReminders(true) }] : []), ...(can('feature.agency_pages') ? [{ key: 'work', label: <Link to="/authorizations">All authorizations to work on</Link> }] : []), ...parts.map((p) => ({ key: p.key, label: <Link to={p.to}>{p.label}</Link> })),
  ];

  const stopOther = () => { setAnother(false); setAllFields(false); if (adding) stopAdding(); };
  const mayAdd = can('authorization.create'); const addOther = mayAdd && (now || d.episode) && !mayAsk; const otherOpen = (another || opened === 'other') && mayAdd;
  const formsCase = member.case_stages && can('plan_form.view') ? forCase : null;
  // With nothing on file, what is next (or that there is nothing) stands by itself over everything.
  const nextCard = now ? <BeforeItEnds a={now} lead={lead} /> : lead;
  const factsOf = (now: RecordRow): Array<[string, string | null | undefined, boolean?]> => { const given = DECIDED.includes(String(now.status)); return [
    ['Service', now._labels?.program_id], ['Health plan', now._labels?.payer_id], ['Number', String((given ? now.plan_reference : now.request_reference ?? now.plan_reference) ?? '')],
    ['Asked for', now.requested_on ? [formatDate(day(now.requested_on)), now.submitted_by_name && `by ${String(now.submitted_by_name)}`].filter(Boolean).join(' ') : null],
    ['Submitted by', now.requested_on ? null : String(now.submitted_by_name ?? '')], ['Sent', routeWords(now.submitted_via as string | null)], ['Expedited', now.expedited ? 'Yes' : null],
    ['One unit', now.unit_type && String(now.unit_type).toLowerCase() !== 'unit' ? String(now.unit_type) : null], ['Service code', [now.service_code, now.modifiers].filter(Boolean).join(' ')],
    ['Answer due', now.status === 'submitted' && now.decision_due ? formatDate(day(now.decision_due)) : null, Boolean(now.decision_due) && day(now.decision_due)! < today],
    ['Reply due', now.status === 'pended' && now.info_due ? formatDate(day(now.info_due)) : null, Boolean(now.info_due) && day(now.info_due)! < today],
    ['Not approved', ['denied', 'partial'].includes(String(now.status)) ? String(now.denial_reason ?? '') : null],
  ]; };
  const menu = <MoreActions label="Actions for the authorization" items={[...(first ? [{ key: 'all', label: <Link to={`/o/authorization/${first.id}`}>All details</Link> }] : []), ...(phone && addOther ? [{ key: 'add', label: 'Add authorization', onClick: () => setAnother(true) }] : []), ...more]} folded={first && <AuthorizationMenu authorization={first} />} />;
  const card = (row: RecordRow, title: string, actions: ReactNode) => <section className="pg-panel am-facts" aria-label={title}>
    <header><h2>{title}</h2>{actions}</header>
    <dl>{factsOf(row).filter(([, v]) => v).map(([k, v, late]) => <div key={k}><dt>{k}</dt><dd className={late ? 'is-late' : undefined}>{v}</dd></div>)}</dl>
  </section>;
  const newer = running && now ? (OPEN.includes(String(now.status)) ? 'New request' : 'Last request') : '';

  return (
    <div className="mm-stack plc-stack am-place">
      <PlaceActions>{addOther && !phone && <Button icon={<Icon name="plus" />} onClick={() => setAnother(true)}>Add authorization</Button>}{(phone || !now) && (now || more.length > 0) && menu}</PlaceActions>
      {[problem, renewing.problem].filter(Boolean).map((x) => <p key={x} role="alert" className="mpp-told is-stop">{x}</p>)}
      {!now && nextCard}
      <div className={now || formsCase ? 'am' : 'am is-one'}>
        <div className="am-col">
          {first && <Summary a={first} called={called} />}
          {running && now && !lead && <Summary a={now} called={called} />}
          {now && nextCard}
          {running && <BeforeItEnds a={running} lead={null} />}
          {p && !(a && GIVEN.includes(a.status)) && <Panel title="Until the plan decides"><Rows label="Until the plan decides" items={[{ key: 'presumptive', title: `Services can go on without an authorization until ${formatDate(p.ends_on)}`, note: <>{called} agreed on {formatDate(p.engaged_on)}.{d.streamlined && <> The streamlined period <Link to={`/o/authorization/${d.streamlined.id}`}>{d.streamlined.number}</Link> runs until {formatDate(d.streamlined.end_date)}.</>}{p.plan_by && !p.requested && ` By the plan’s guide the request can go until ${formatDate(p.plan_by)}.`}{p.task_by && !p.requested && ` Its task is due ${formatDate(p.task_by)}, after the plan’s day.`} <Said words={p.source}>Where this comes from</Said></>, actions: d.canEdit && !d.streamlined ? <Button size="small" loading={busy} onClick={() => void run(() => api(`/api/members/${id}/authorization/streamlined`, { json: {} }), 'Streamlined period started')}>Start streamlined period</Button> : undefined }]} /></Panel>}
          {renewing.on && r && <RenewalPath r={r} ready={must.every((i) => i.key === 'still_needs')} />}
          {renewing.on && r && <RenewalNeed called={called} memberId={id} r={r} canEdit={d.canEdit} renewing={renewing} />}
          {items.length > 0 && !out && (!renewing.on || r?.draft_id) && (() => {
            const ready = `${done.length} of ${items.filter((i) => i.done || !i.optional).length} ready`;
            // Once the plan approved, the list of the first request is nothing left to do: it stays, folded.
            const past = !renewing.on && Boolean(a && GIVEN.includes(a.status));
            const list = <>
              {open.length > 0 && <Rows label="Missing" items={open.map(need)} />}
              {done.length > 0 && <Fold title="Ready" summary={done.length === 1 ? '1 check done' : `${done.length} checks done`} open={!open.length}><Rows label="Ready" items={done.map(need)} /></Fold>}
              {d.rules && <Fold title="Plan’s timing"><p className="mm-line">{d.rules.routine} {d.rules.urgent}{d.kind === 'reauthorization' ? ` ${d.rules.renewal}` : ''} {d.rules.expected} {d.rules.public_guide}</p></Fold>}
              {mayAsk && must.length > 0 && <p className="mm-line mm-after">Already sent it? <button type="button" className="mm-link" onClick={() => setAsk('send')}>Record the request</button></p>}
            </>;
            return (
              <Panel className="am-need" title={past ? `First request to ${plan}` : `What ${plan} needs`} extra={past ? undefined : <span className="mm-line">{ready}</span>}>
                {past ? <Fold title="Checklist" summary={ready}>{list}</Fold> : list}
              </Panel>
            );
          })()}
          {first && <UsedBy a={first} memberId={id} />}
          {others.length > 0 && <Panel title="Other authorizations" count={others.length}><Rows label="Other authorizations" items={others.slice(0, 6).map(other)} /></Panel>}
        </div>
        {(now || formsCase) && <div className="am-col am-side">
          {first && card(first, 'Authorization', menu)}
          {running && now && card(now, newer, <MoreActions label={`Actions for the ${newer.toLowerCase()}`} items={[{ key: 'all', label: <Link to={`/o/authorization/${now.id}`}>All details</Link> }]} folded={<AuthorizationMenu authorization={now} />} />)}
          {formsCase && <div className="am-plan"><FormHoldsCard episodeId={formsCase} /><FormsCard memberId={id} episodeId={formsCase} /></div>}
        </div>}
      </div>
      {asking && d.episode && <AuthorizationDialog ask={asking} memberId={id} d={d} id={a?.id ?? null} onClose={closeAsk} onDone={(what, decision) => { closeAsk(); setJust(what === 'decision' && decision !== 'denied' ? (decision === 'partial' ? 'Approved in part' : 'Approved') : null); void refresh(); }} />}
      {packet && <PacketDialog authorizationId={packet} memberId={id} onClose={() => setPacket(null)} />}{appeal && now && <AskDialog kind="appeal" a={now} onClose={() => { setAppeal(false); void refresh(); }} />}{reminders && r && <AuthorizationReminders days={r.alert_days} percent={r.unit_percent ?? 80} onClose={() => { setReminders(false); void refresh(); }} />}
      {fixing && <RecordForm object="episode" open={Boolean(episode.data)} record={episode.data} focus={fixing} onClose={() => setFixing(null)} onSaved={() => void refresh()} />}
      {renewing.windows}
      {otherOpen && !allFields && <AddAuthorizationPanel memberId={id} defaults={defaults} payerName={payerName} onAllFields={() => setAllFields(true)} onClose={stopOther} onSaved={() => { stopOther(); void refresh(); }} />}
      <RecordForm object="authorization" title="Add authorization" open={otherOpen && allFields} onClose={stopOther} defaults={defaults} defaultLabels={labels} onSaved={() => void refresh()} />
    </div>
  );
}
