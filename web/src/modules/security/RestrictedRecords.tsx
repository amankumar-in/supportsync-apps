// Records with a sensitive tag: one neutral entry on the member for people approved for at least one of its tags, opening with a reason, the line that stands on
// every page while they are open, and their list. Precedent: Epic Break-the-Glass (reason first, then the record under a banner that ends it).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { ApiError, isMissing } from '../../lib/api';
import { formatClock, formatDate } from '../../lib/format';
import { memberWay } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { useWayBack } from '../../lib/way-back';
import { sameAbout, setRestrictedOpening, useRestrictedOpening, type About } from '../../lib/restricted';
import { OrInError } from '../../platform/EnteredInErrorPage';
import { recordPath } from '../../platform/FieldValue';
import { Icon } from '../../ui/Icon';
import { Band, Rows } from '../../ui/Cards';
import { Head, MoreActions, Nothing, Notice, Page, Panel, Status } from '../../ui/Page';
import { act } from '../cards/data';
import '../../styles/security.css';
import '../../styles/member-papers.css';

interface Present { present: boolean; member_id?: string; idle_minutes?: number; bases?: Array<{ value: string; label: string }>; opening?: { id: string; ends_at: string } | null }
interface Row { object: string; kind: string; id: string; name: string; on: string; tags: string[] }
const text = (e: unknown, other: string) => (e instanceof ApiError ? e.message : other);
/** Where the opened records are, and where the person stands once they are closed. */
const pathOf = (a: About) => ('member_id' in a ? `/restricted/${a.member_id}` : a.object === 'referral' ? `/referrals/${a.record_id}` : a.object === 'calendar_event' ? '/calendar' : recordPath(a.object, a.record_id));
const homeOf = (a: About) => ('member_id' in a ? `/o/member/${a.member_id}` : a.object === 'referral' ? '/referrals' : a.object === 'calendar_event' ? '/calendar' : `/o/${a.object}`);
const usePresent = (about: About, often = false) => useQuery({ queryKey: ['restricted-present', about], queryFn: () => act<Present>('get_restricted_records', about), retry: false, refetchInterval: often ? 60_000 : false });

/** Nothing at all for somebody without an approval: not even that there could be something. */
export function RestrictedEntry({ memberId }: { memberId: string }) {
  const about = { member_id: memberId }; const q = usePresent(about); const opened = useRestrictedOpening(); const go = useNavigate(); const [asking, setAsking] = useState(false);
  if (!q.data?.present) return null;
  return (
    <Panel title="Restricted records">
      <Rows items={[{ key: 'open', icon: 'lock', tone: 'warn', title: 'Open restricted records', note: sameAbout(opened?.about, about) ? 'They are open to you now.' : 'You give a reason first, and it is logged.', onClick: () => (sameAbout(opened?.about, about) ? go(pathOf(about)) : setAsking(true)) }]} />
      {asking && <OpenDialog about={about} idle={q.data.idle_minutes ?? 30} bases={q.data.bases} onClose={() => setAsking(false)} />}
    </Panel>
  );
}

/** The page of a record that could not be read. Whoever is approved for its tags gets the step that opens it, together with the member's other restricted records;
 *  everybody else reads what stands there for a record that does not exist. A page of a taggable kind puts it around its "not found". */
export function OrRestricted({ object, id, status, children }: { object: string; id: string | undefined; status: unknown; children: ReactNode }) {
  const { object: objectOf } = useMeta(); const def = objectOf(object); const closed = Boolean(id && def?.fields.some((f) => f.key === 'sensitive_tags') && status instanceof ApiError && [403, 404].includes(status.status));
  return closed ? <RestrictedRecord object={object} id={id!} title={`Restricted ${def!.label.toLowerCase()}`} other={children} whole /> : isMissing(status) ? <OrInError object={object} id={id}>{children}</OrInError> : <>{children}</>;
}

/** The page of one restricted record before it is opened. `other` stands there for everybody else: the same words as for a record that does not exist. */
export function RestrictedRecord({ object, id, title, back, other, whole }: { object: string; id: string; title: string; back?: { to: string; label: string }; other: ReactNode; whole?: boolean }) {
  const one = { object, record_id: id }; const q = usePresent(one); const about: About = whole && q.data?.member_id ? { member_id: q.data.member_id } : one; const client = useQueryClient(); const [asking, setAsking] = useState(false);
  if (q.isLoading) return <Page><Skeleton active /></Page>; if (!q.data?.present) return <OrInError object={object} id={id}>{other}</OrInError>;
  return (
    <Page cards>
      <Head title={title} back={back} />
      <Band mark={<Icon name="lock" size={24} />} title="Give a reason to open it" actions={<Button type="primary" onClick={() => setAsking(true)}>Open record</Button>}>Each opening and each record you read is logged.</Band>
      {asking && <OpenDialog about={about} idle={q.data.idle_minutes ?? 30} bases={q.data.bases} onClose={() => setAsking(false)} onOpened={whole ? () => void client.invalidateQueries() : undefined} />}
    </Page>
  );
}

/** The step for a place that shows a restricted entry without its words (the calendar). The person stays where they are, and the entry fills in. */
export function OpenHere({ about, onOpened }: { about: About; onOpened: () => void }) {
  const q = usePresent(about); const [asking, setAsking] = useState(false); if (!q.data?.present) return null;
  return <><Button icon={<Icon name="lock" />} onClick={() => setAsking(true)}>Open restricted records</Button>{asking && <OpenDialog about={about} idle={q.data.idle_minutes ?? 30} bases={q.data.bases} onClose={() => setAsking(false)} onOpened={onOpened} />}</>;
}

function OpenDialog({ about, idle, bases, onClose, onOpened }: { about: About; idle: number; bases?: Array<{ value: string; label: string }>; onClose: () => void; onOpened?: () => void }) {
  const { picklist } = useMeta(); const go = useNavigate(); const client = useQueryClient(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const open = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null);
    try { const o = await act<{ id: string; ends_at: string }>('open_restricted_records', { ...about, ...v }); setRestrictedOpening({ id: o.id, about, endsAt: o.ends_at }); void client.invalidateQueries(); onClose(); if (onOpened) onOpened(); else go(pathOf(about)); }
    catch (e) { setError(text(e, 'Not opened. Try again.')); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Open restricted records" okText="Open records" okButtonProps={{ loading: busy }} onOk={() => void open()} onCancel={onClose} width={520} destroyOnHidden>
      <Notice of={[error && { tone: 'bad', title: error }]} />
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><Select options={(picklist('restricted_open_reason')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        {bases && <Form.Item name="basis" label="Basis for substance use treatment records" rules={[{ required: true, message: 'Basis is required.' }]}><Select options={bases} /></Form.Item>}
        <Form.Item name="details" label="Details" rules={[{ required: true, whitespace: true, min: 10, message: 'Describe the need in at least 10 characters.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
        <p>Each opening and each record you read is logged. The records close after {idle} minutes without use.</p>
      </Form>
    </Modal>
  );
}

/** Stands on every page while restricted records are open in this tab, and closes them. What was read is dropped from the tab by loading it anew. */
export function RestrictedBar() {
  const opened = useRestrictedOpening(); return opened ? <OpenLine id={opened.id} about={opened.about} endsAt={opened.endsAt} /> : null;
}
function OpenLine({ id, about, endsAt }: { id: string; about: About; endsAt: string }) {
  const home = homeOf(about); const q = usePresent(about, true); const [busy, setBusy] = useState(false); const [ended, setEnded] = useState(false); const until = q.data?.opening?.id === id ? q.data.opening.ends_at : endsAt;
  const gone = Boolean(q.data && q.data.opening?.id !== id && !q.isFetching) || (q.error instanceof ApiError && [403, 404].includes(q.error.status));
  useEffect(() => { const t = setInterval(() => { if (new Date(until).getTime() <= Date.now()) setEnded(true); }, 5_000); return () => clearInterval(t); }, [until]);
  useEffect(() => { if (gone || ended) { setRestrictedOpening(null); location.assign(home); } }, [gone, ended, home]);
  const close = async () => { setBusy(true); try { await act('close_restricted_records', { opening_id: id }); } finally { setRestrictedOpening(null); location.assign(home); } };
  return (
    <section className="tk-run" aria-label="Restricted records">
      <Icon name="lock" /><Link to={pathOf(about)}>Restricted records are open until {formatClock(until)}</Link>
      <span className="tk-run-do"><Button loading={busy} onClick={() => void close()}>Close records</Button></span>
    </section>
  );
}

export function RestrictedRecordsPage() {
  const { memberId = '' } = useParams(); const opened = useRestrictedOpening(); const { picklist, can } = useMeta(); const [removing, setRemoving] = useState<Row | null>(null);
  const mine = sameAbout(opened?.about, { member_id: memberId }); const back = useWayBack(memberWay(memberId, useRecord('member', memberId).data?._name as string | undefined));
  const q = useQuery({ queryKey: ['restricted-list', memberId, opened?.id], queryFn: () => act<{ records: Row[] }>('list_restricted_records', { member_id: memberId }), enabled: mine, retry: false });
  if (!mine) return <Navigate to={`/o/member/${memberId}`} replace />;
  const label = (t: string) => picklist('sensitive_tag')?.options.find((o) => o.value === t)?.label ?? t; const officer = can('privacy.grant_sensitive');
  return (
    <Page cards>
      <Head title="Restricted records" back={back} />
      <Panel title="Records with a sensitive tag" count={q.data?.records.length || undefined}>
        {q.isLoading ? <Skeleton active paragraph={{ rows: 4 }} /> : q.isError ? <Nothing title={text(q.error, 'The list could not be loaded.')} action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : !q.data?.records.length ? <Nothing title="No record of this member is restricted." /> : <Rows items={q.data.records.map((r) => ({
          key: r.id, day: r.on, past: true, title: r.name, note: `${r.kind}, ${formatDate(r.on)}`, to: recordPath(r.object, r.id), end: <span className="mpp-acts">{r.tags.map((t) => <Status key={t} tone="warn">{label(t)}</Status>)}</span>,
          actions: officer && <MoreActions label={`Actions for ${r.name}`} items={[{ key: 'remove', label: 'Remove sensitive tag', onClick: () => setRemoving(r) }]} />,
        }))} />}
      </Panel>
      {removing && <RemoveDialog row={removing} label={label} onClose={() => setRemoving(null)} />}
    </Page>
  );
}

function RemoveDialog({ row, label, onClose }: { row: Row; label: (t: string) => string; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null);
    try { await act('remove_sensitive_tags', { object: row.object, record_id: row.id, ...v }); void message.success('Sensitive tag removed'); void client.invalidateQueries({ queryKey: ['restricted-list'] }); onClose(); }
    catch (e) { setError(text(e, 'Not saved. Try again.')); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Remove sensitive tag" okText="Remove tag" okButtonProps={{ loading: busy, danger: true }} onOk={() => void save()} onCancel={onClose} width={520} destroyOnHidden>
      <Notice of={[error && { tone: 'bad', title: error }]} />
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ tags: row.tags.length === 1 ? row.tags : [] }}>
        <Form.Item name="tags" label="Sensitive tags" rules={[{ required: true, message: 'Choose at least one tag.' }]}><Checkbox.Group className="l-grid l-g8" options={row.tags.map((t) => ({ value: t, label: label(t) }))} /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 5, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
        <Notice of={[{ tone: 'warn', title: 'Without a tag, everyone who may see restricted information on this member can open the record.' }]} />
      </Form>
    </Modal>
  );
}
