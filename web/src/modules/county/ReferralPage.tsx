// One county referral: where it stands and the next step, the units session by session, and what the county authorized. Precedent: the authorization record of Salesforce Health
// Cloud (units authorized, used and left, with the visits that used them) and CaseWorthy's service ledger.
import { count } from '../../lib/format';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, InputNumber, Skeleton, type MenuProps } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { RecordRow } from '../../lib/types';
import { useSeen } from '../../lib/recent';
import { belongsTo } from '../../lib/belongs';
import { formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { RecordHistory } from '../../platform/RecordPage';
import { Choose } from '../../ui/Choose';
import { Icon, type IconName } from '../../ui/Icon';
import { Columns, Facts, Fold, Folds, Head, Lead, MoreActions, Nothing, Notice, Page, Section, Side, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { RecordFiles } from '../documents/files/RecordFiles';
import { MemberFacts } from '../members/Head';
import { AnswerDialog, CloseDialog, ContactDialog, EditDialog, ExtensionDialog, VersionDialog } from './dialogs';
import { SafetyCheck, SafetyList, useSafety } from './SafetyCheck';
import type { Detail, Queue, Session, Step } from './types';
import { Verify } from './Verify';

const ICON: Record<Step['key'], IconName> = { verify: 'file', safety: 'shield', version: 'file', contact: 'phone', reach: 'phone', book: 'calendar', attendance: 'group', units: 'list', answer: 'reply', extend: 'clock', close: 'flag' };
const STATUS: Record<string, [Tone, string]> = { received: ['warn', 'To verify'], active: ['good', 'Active'], superseded: ['none', 'Earlier version'], closed: ['none', 'Closed'] };
type Dialog = 'safety' | 'contact' | 'extend' | 'answer' | 'close' | 'version' | 'edit' | null;

export function ReferralPage() {
  const { id = '' } = useParams(); const navigate = useNavigate(); const client = useQueryClient(); const { message } = App.useApp(); const { can, option, personName } = useMeta(); const { modal } = App.useApp(); const [dialog, setDialog] = useState<Dialog>(null);
  const q = useQuery({ queryKey: ['county', 'referral', id], queryFn: () => act<Detail>('show_county_referral', { id }) }); const d = q.data; const r = d?.record; const live = r?.status === 'active';
  useSeen('county_authorization', r?.id); const safety = useSafety(id, Boolean(d?.dv && r?.member_id && r.status !== 'superseded')).data; const services = useQuery({ queryKey: ['county', 'services'], queryFn: () => act<Queue>('list_county_referrals', { tab: 'verify' }), enabled: r?.status === 'received' }).data?.services ?? [];
  const back = belongsTo(r as RecordRow | undefined, can) ?? { to: '/county-referrals', label: 'County referrals' };
  if (q.isLoading) return <Page cards parts className="is-setup"><Head title="County referral" back={back} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!d || !r) return <Page cards parts className="is-setup"><Head title="County referral" back={back} /><Nothing title="This county referral could not be opened." action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Page>;
  const names = (r._labels ?? {}) as Record<string, string>; const member = names.member_id ?? null; const [tone, word] = STATUS[String(r.status)] ?? ['none', String(r.status)]; const newer = d.versions.find((v) => v.status === 'active' && v.version > Number(r.version));
  const set = async (s: Session, values: Partial<{ units: number; invoice: boolean }>) => { try { await act('set_county_session', { id, event_id: s.event_id, ...values }); } catch (e) { void message.error(e instanceof Error ? e.message : 'This could not be saved.'); } finally { await client.invalidateQueries({ queryKey: ['county'] }); } };
  // Accepting what the rules suggest is one click with the result in words; each line can still be set by hand.
  const suggest = () => { const wait = d.ledger.sessions.filter((x) => x.attendance && x.units === null); const units = wait.reduce((n, x) => n + (x.suggested ?? 0), 0); const billed = wait.filter((x) => (x.suggested ?? 0) > 0 && !x.outside_dates).length;
    modal.confirm({ title: `Set ${wait.length} ${wait.length === 1 ? 'session' : 'sessions'} as suggested?`, content: `${units} ${units === 1 ? 'unit' : 'units'} used, ${billed} ${billed === 1 ? 'session' : 'sessions'} on the invoice. You can change each session afterward.`, okText: 'Set as suggested', onOk: async () => { try { await act('accept_county_suggestions', { id }); void message.success('Sessions set'); } catch (e) { void message.error(e instanceof Error ? e.message : 'This could not be saved.'); } finally { await client.invalidateQueries({ queryKey: ['county'] }); } } }); };
  const s = d.step; const does: Partial<Record<Step['key'], Dialog>> = { safety: 'safety', contact: 'contact', reach: 'contact', book: 'contact', answer: 'answer', extend: 'extend', close: 'close' };
  const step = s && s.key !== 'verify' && d.can_edit ? (s.link?.startsWith('/') ? <Button type="primary" onClick={() => navigate(s.link!)}>{s.action}</Button> : s.link ? <Button type="primary" onClick={suggest}>{s.action}</Button> : <Button type="primary" onClick={() => setDialog(does[s.key] ?? null)}>{s.action}</Button>) : null;
  const menu: MenuProps['items'] = d.can_edit ? [
    ...(r.status !== 'closed' && r.status !== 'superseded' ? [{ key: 'edit', icon: <Icon name="edit" />, label: 'Edit details', onClick: () => setDialog('edit') }] : []),
    ...(live ? [{ key: 'contact', icon: <Icon name="phone" />, label: 'Record contact', onClick: () => setDialog('contact') }] : []), ...(d.dv && r.member_id && safety ? [{ key: 'safety', icon: <Icon name="shield" />, label: 'Record safety check', onClick: () => setDialog('safety') }] : []),
    ...(live && r.extension_status !== 'requested' ? [{ key: 'extend', icon: <Icon name="clock" />, label: 'Request extension', onClick: () => setDialog('extend') }] : []), ...(live && r.extension_status === 'requested' ? [{ key: 'answer', icon: <Icon name="reply" />, label: 'Record the county’s answer', onClick: () => setDialog('answer') }] : []),
    ...(live && can('county_authorization.create') ? [{ key: 'version', icon: <Icon name="copy" />, label: 'Add version', onClick: () => setDialog('version') }] : []),
    ...(live ? [{ type: 'divider' as const }, { key: 'close', icon: <Icon name="flag" />, label: 'Close referral', onClick: () => setDialog('close') }] : []),
  ] : [];
  const clock = (c: Detail['clocks']['contact']) => (c.due ? <><span className={c.due < d.today ? 'cy-late' : undefined}>{formatDate(c.due)}</span><small className="cy-sub">{c.confirmed ? c.source : 'Agency reminder. The contract source is not confirmed.'}</small></> : <span className="cy-quiet">No deadline set</span>);
  const L = d.ledger; const open = r.status === 'received';
  const sessions = (
    <Section title="Sessions" className="cy-sessions" extra={<span className="cy-total l-quiet"><b>{L.used}</b> of {L.authorized} units used, {L.remaining} left</span>}>
      <div id="sessions" />
      {!L.sessions.length ? <p className="cy-quiet">No sessions yet</p> : <DataTable<Session> rowKey="event_id" size="small" pagination={false} dataSource={[...L.sessions].reverse()} opens={{ to: (x) => `/calendar?event=${x.event_id}` }} cards={['attendance', 'units', 'invoice']} columns={[
        { title: 'Session', key: 'title', render: (_, x) => <><b>{formatDate(x.on)}</b><small className="cy-sub">{x.title}{x.makeup ? ', make-up' : ''}</small>{x.outside_dates && <Status tone="warn">Outside the authorized dates</Status>}</> },
        { title: 'Attendance', key: 'attendance', render: (_, x) => (x.attendance ? <>{option('group_attendance_status', x.attendance)?.label ?? x.attendance}{['attended', 'late', 'left_early'].includes(x.attendance) && !x.evidence && <small className="cy-sub">No signature</small>}</> : <span className="cy-quiet">Not marked</span>) },
        { title: 'Units', key: 'units', render: (_, x) => (!d.can_edit || !live ? x.units ?? '' : <span className="ss-contents" data-saves-itself><InputNumber key={`${x.event_id}:${x.units}`} aria-label={`Units on ${formatDate(x.on)}`} className="cy-units" size="small" min={0} max={24} disabled={!x.attendance} defaultValue={x.units ?? undefined} placeholder={x.suggested === null ? undefined : String(x.suggested)} onBlur={(e) => { const v = e.target.value.trim() === '' ? null : Number(e.target.value); if (v !== null && !Number.isNaN(v) && v !== x.units) void set(x, { units: v }); }} onPressEnter={(e) => (e.target as HTMLInputElement).blur()} /></span>) },
        { title: 'On the invoice', key: 'invoice', render: (_, x) => <>{!d.can_edit || !live ? (x.invoice === null ? '' : x.invoice ? 'Yes' : 'No') : <Choose label={`On the invoice, ${formatDate(x.on)}`} disabled={!x.attendance} value={x.invoice === null ? null : x.invoice ? 'yes' : 'no'} onChange={(v) => void set(x, { invoice: v === 'yes' })} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />}{x.invoice_number && <small className="cy-sub">Invoice {x.invoice_number}</small>}</> },
      ]} />}
      {live && L.sessions.some((x) => x.attendance && x.units === null) && <p className="cy-by">Gray numbers come from the program’s rules. Enter a number to override.</p>}
    </Section>
  );
  return (
    <Page cards parts className="is-setup">
      <Head title={member ? `County referral for ${member}` : `County referral ${String(r.number)}, no member yet`} tab={`County referral ${String(r.number)}`} back={back} status={<Status tone={tone}>{word}</Status>} actions={<MoreActions items={menu} />}
        about={<>{Boolean(r.member_id) && <MemberFacts id={String(r.member_id)} />}<span className="pg-piece">Service <b>{d.service_label}</b></span><span className="pg-piece">Referral number <b>{String(r.referral_number)}</b>{Number(r.version) > 1 || d.versions.length > 1 ? `, version ${Number(r.version)}` : ''}</span></>} />
      <Notice of={[newer && { tone: 'info', title: `Version ${newer.version} is in use`, why: 'This is what the county authorized earlier.', action: <Button onClick={() => navigate(`/county-referrals/${newer.id}`)}>Open version {newer.version}</Button> }]} />
      {s && !open && <Lead icon={s.late ? 'late' : ICON[s.key]} tone={s.late ? 'bad' : ['safety', 'extend', 'close'].includes(s.key) ? 'warn' : 'here'} title={s.title} actions={step}>{[s.detail, s.due && `${s.late ? 'Was due' : 'Due'} ${formatDate(s.due)}.`].filter(Boolean).join(' ')}</Lead>}
      {open ? <Verify key={String(r.updated_at)} d={d} member={member} services={services} /> : (
        <Columns side={<>
          <Side title="Authorization"><Facts items={[Boolean(r.member_id) && ['Member', <Link key="m" to={`/o/member/${String(r.member_id)}`}>{member}</Link>], ['Service', d.service_label], ['People', String(r.people)], ['Dates', `${formatDate(r.start_date)} to ${formatDate(r.end_date)}`], ['Units', `${L.authorized}`], r.extension_status === 'requested' && ['Extension requested', `${String(r.extension_units)} units${r.extension_end ? `, until ${formatDate(r.extension_end)}` : ''}`], r.extension_status === 'denied' && ['Extension denied', String(r.extension_reference ?? '')], ['County', names.payer_id], ['Program', names.program_id], Boolean(r.closed_on) && ['Closed', formatDate(r.closed_on)]]} /></Side>
          <Side title="First contact"><Facts items={[['Received', formatDateTime(r.received_at)], ['First attempt', r.first_attempt_at ? formatDateTime(r.first_attempt_at) : <span key="a" className="cy-quiet">Not recorded</span>], ['Reached', r.reached_at ? formatDateTime(r.reached_at) : <span key="r" className="cy-quiet">Not recorded</span>], !r.reached_at && ['Contact due', clock(d.clocks.contact)], ['Booked', r.booked_at ? formatDateTime(r.booked_at) : <span key="b" className="cy-quiet">Not recorded</span>], !r.booked_at && ['Booking due', clock(d.clocks.booking)]]} /></Side>
          <Side title="Referred by"><Facts items={[['From', String(r.source)], Boolean(r.worker_name) && ['Worker', String(r.worker_name)], Boolean(r.worker_phone) && ['Phone', <a key="p" href={`tel:${String(r.worker_phone)}`}>{formatPhone(r.worker_phone)}</a>], Boolean(r.worker_email) && ['Email', <a key="e" href={`mailto:${String(r.worker_email)}`}>{String(r.worker_email)}</a>], Boolean(r.client_number) && ['Client number', String(r.client_number)], Boolean(r.owner_id) && ['Owner', personName(r.owner_id)]]} /></Side>
          {d.versions.length > 1 && <Side title="Versions"><ul className="cy-versions l-list">{d.versions.map((v) => <li key={v.id}>{v.id === r.id ? <b>Version {v.version}</b> : <Link to={`/county-referrals/${v.id}`}>Version {v.version}</Link>}<small className="cy-sub">{v.units} units, {formatDate(v.start_date)} to {formatDate(v.end_date)}</small></li>)}</ul></Side>}
        </>}>
          {safety && <Section title="Safe contact" extra={d.can_edit && s?.key !== 'safety' && <Button type="link" size="small" onClick={() => setDialog('safety')}>Record check</Button>}><SafetyList s={safety} /></Section>}
          {sessions}
          {live && <Section title="Next sessions" extra={<Link to="/calendar">Open calendar</Link>}>{d.upcoming.length ? <ul className="cy-versions l-list">{d.upcoming.map((x) => <li key={x.id}><Link to={`/calendar?event=${x.id}`}>{x.title}</Link><small className="cy-sub">{formatDateTime(x.start_at)}</small></li>)}</ul> : <p className="cy-quiet">Not registered for a session</p>}</Section>}
          <Folds>
            {Boolean(r.reporting) && <Fold title="Reporting instructions" summary={String(r.reporting).slice(0, 90)}><p className="l-pre">{String(r.reporting)}</p></Fold>}
            {Boolean(r.notes) && <Fold title="Notes" summary={String(r.notes).slice(0, 90)}><p className="l-pre">{String(r.notes)}</p></Fold>}
            {Array.isArray(r.closing_done) && <Fold title="Closing checklist" summary={`${count(r.closing_done.length, 'step')} done`}><Facts items={(r.closing_done as Array<{ step: string; by_name: string; at: string }>).map((c) => [c.step, `${c.by_name}, ${formatDateTime(c.at)}`])} /></Fold>}
            {can('document.view') && <Fold title="Documents" summary="County letters and attachments"><RecordFiles object="county_authorization" id={r.id} label={String(r.number)} category="referral" emptyText="No documents" /></Fold>}
            <Fold title="History" summary={`Last change ${formatDateTime(r.updated_at)}`}><RecordHistory object="county_authorization" id={r.id} /></Fold>
          </Folds>
        </Columns>
      )}
      {dialog === 'safety' && <SafetyCheck id={id} name={member} onClose={() => setDialog(null)} />}
      {dialog === 'contact' && <ContactDialog r={r} onClose={() => setDialog(null)} />}
      {dialog === 'extend' && <ExtensionDialog r={r} onClose={() => setDialog(null)} />}
      {dialog === 'answer' && <AnswerDialog r={r} onClose={() => setDialog(null)} onVersion={(x) => navigate(`/county-referrals/${x}`)} />}
      {dialog === 'version' && <VersionDialog r={r} onClose={() => setDialog(null)} onVersion={(x) => navigate(`/county-referrals/${x}`)} />}
      {dialog === 'close' && <CloseDialog d={d} onClose={() => setDialog(null)} />}
      {dialog === 'edit' && <EditDialog r={r} member={member} onClose={() => setDialog(null)} />}
    </Page>
  );
}
