// The short steps around a listing: report it, decide on a suggestion, verify it, put it on a list, and give it to a member.
import { App, Button, Form, Input, Skeleton, Switch } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { API_URL } from '../../config';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { FieldDef, RecordRow } from '../../lib/types';
import { listRecords, useSaveRecord } from '../../lib/records';
import { FieldValue } from '../../platform/FieldValue';
import { LookupInput } from '../../platform/FieldInput';
import { ListInput } from '../../platform/ListInput';
import { Choose } from '../../ui/Choose';
import { Facts, Notice } from '../../ui/Page';
import { FormDialog, required } from '../billing/shared';
import { act } from '../cards/data';
import { usePickLabel } from '../clinical/shared';
import { DAYS, HOW, type Hours, type Suggestion } from './data';
import { ListingForm } from './ListingForm';

export const paperPath = (shareId: string) => `${API_URL}/api/resources/shares/${shareId}/paper`;
const Reason = ({ name, label, max = 1000 }: { name: string; label: string; max?: number }) => <Form.Item name={name} label={label} rules={[required(label)]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={max} /></Form.Item>;

export function ReportDialog({ listing, onClose }: { listing: { id: string; name: string }; onClose: () => void }) {
  const { message } = App.useApp();
  return (
    <FormDialog<{ kind: string; note: string }> title="Report a problem" about={listing.name} ok="Report" initial={{ kind: 'outdated' }} onClose={onClose} onSave={async (v) => { await act('suggest_resource_change', { resource_id: listing.id, kind: v.kind, note: v.note }); message.success('Problem reported'); }}>
      <Form.Item name="kind" label="Problem" rules={[required('Problem')]}><Choose options={[{ value: 'outdated', label: 'Details are out of date' }, { value: 'closed', label: 'Program is closed' }]} /></Form.Item>
      <Reason name="note" label="What is wrong" />
    </FormDialog>
  );
}
export function VerifyDialog({ listing, onClose }: { listing: { id: string; name: string }; onClose: () => void }) {
  const { message } = App.useApp();
  return <FormDialog<{ verified_how: string }> title="Verify listing" about={listing.name} ok="Verify listing" onClose={onClose} onSave={async (v) => { await act('verify_resource', { resource_id: listing.id, ...v }); message.success('Listing verified'); }}><Form.Item name="verified_how" label="How were the details checked" rules={[required('How the details were checked')]}><Choose options={HOW} /></Form.Item></FormDialog>;
}

const clock = (t: string) => { const [h, m] = t.split(':').map(Number) as [number, number]; return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`; };
const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const HoursWords = ({ value }: { value: Hours | null | undefined }) => (!value || (!value.always && !Object.keys(value.days ?? {}).length) ? <span className="ss-empty">Not recorded</span> : value.always ? <>Open 24 hours, every day</> : <span className="rd-week">{DAYS.map((d, i) => <span key={d}><b>{DAY[i]}</b><span>{value.days?.[d]?.length ? value.days[d]!.map(([a, b]) => `${clock(a)} to ${clock(b)}`).join(', ') : 'Closed'}</span></span>)}</span>);
const Value = ({ field, value }: { field?: FieldDef; value: unknown }) => (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length) ? <span className="ss-empty">Empty</span> : field?.key === 'hours' ? <HoursWords value={value as Hours} /> : field ? <FieldValue field={field} record={{ id: '', [field.key]: value } as RecordRow} /> : <>{String(value)}</>);

const KIND: Record<Suggestion['kind'], string> = { edit: 'New details', outdated: 'Details are out of date', closed: 'Program is closed' };
export const kindWords = (k: Suggestion['kind']) => KIND[k];
/** A manager verifies a suggestion and accepts it, corrects it first, or declines it. */
export function ReviewDialog({ listing, suggestion: s, onClose }: { listing: RecordRow; suggestion: Suggestion; onClose: () => void }) {
  const { object } = useMeta(); const { message } = App.useApp(); const fields = object('resource')?.fields ?? []; const [correct, setCorrect] = useState(false); const accept = s.kind === 'closed' ? 'Close listing' : 'Accept';
  if (correct) return <ListingForm listing={listing} mode="manage" accept={{ id: s.id, changes: s.changes }} onClose={onClose} />;
  return (
    <FormDialog<{ decision: 'accept' | 'decline'; verified_how?: string; reason?: string }> wide title="Review suggestion" about={String(listing.name)} ok="Save decision" initial={{ decision: 'accept' }} onClose={onClose} extra={<Button onClick={() => setCorrect(true)}>Correct first</Button>}
      onSave={async (v) => { await act('decide_resource_suggestion', { suggestion_id: s.id, decision: v.decision, verified_how: v.decision === 'accept' ? v.verified_how : null, reason: v.reason ?? null }); message.success(v.decision === 'accept' ? 'Suggestion accepted' : 'Suggestion declined'); }}>
      {(form) => <>
        <Facts items={[['Suggestion', KIND[s.kind]], ['From', `${s.suggested_name ?? 'Staff'}, ${formatDate(s.created_at)}`], s.note && ['Comments', s.note]]} />
        {s.changes && <div className="rd-compare" role="table" aria-label="Suggested changes"><div role="row"><span role="columnheader">Detail</span><span role="columnheader">Now</span><span role="columnheader">Suggested</span></div>{Object.entries(s.changes).map(([k, v]) => { const f = fields.find((x) => x.key === k); return <div role="row" key={k}><b role="cell">{f?.label ?? k}</b><span role="cell" data-label="Now"><Value field={f} value={listing[k]} /></span><span role="cell" data-label="Suggested"><Value field={f} value={v} /></span></div>; })}</div>}
        <Form.Item name="decision" label="Decision" rules={[required('Decision')]}><Choose options={[{ value: 'accept', label: accept }, { value: 'decline', label: 'Decline' }]} /></Form.Item>
        <Form.Item noStyle dependencies={['decision']}>{() => (form.getFieldValue('decision') === 'decline' ? <Reason name="reason" label="Reason" max={500} /> : <Form.Item name="verified_how" label="How were the details checked" rules={[required('How the details were checked')]}><Choose options={HOW} /></Form.Item>)}</Form.Item>
      </>}
    </FormDialog>
  );
}

export function ListDialog({ list, items, onClose }: { list?: RecordRow | null; /** Listings to start with. */ items?: string[]; onClose: () => void }) {
  const save = useSaveRecord('resource_list'); const { message } = App.useApp();
  return (
    <FormDialog<{ name: string; description?: string; items: string[]; published: boolean }> title={list ? 'Edit list' : 'New list'} ok="Save list" onClose={onClose} initial={list ? { name: String(list.name), description: (list.description as string | null) ?? undefined, items: (list.items as string[] | null) ?? [], published: list.published === true } : { items: items ?? [], published: false }}
      onSave={async (v) => { await save.mutateAsync({ id: list?.id, values: { ...v, description: v.description?.trim() || null } }); message.success('List saved'); }}>
      <Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={120} /></Form.Item><Form.Item name="description" label="Description"><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={500} /></Form.Item>
      <Form.Item name="items" label="Directory listings" rules={[required('Directory listings')]}><ListInput listOf="resource" /></Form.Item>
      <Form.Item name="published" label="Published to all staff" valuePropName="checked" required><Switch /></Form.Item>
    </FormDialog>
  );
}
/** Puts listings on a list that exists, or on a new one. */
export function AddToListDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone?: () => void }) {
  const save = useSaveRecord('resource_list'); const { message } = App.useApp(); const [fresh, setFresh] = useState(false); const lists = useQuery({ queryKey: ['records', 'resource_list', 'all'], queryFn: () => listRecords('resource_list', { pageSize: 200 }) }).data?.records;
  if (fresh || lists?.length === 0) return <ListDialog items={ids} onClose={onClose} />;
  return (
    <FormDialog<{ list: string }> title="Add to list" ok="Add to list" onClose={onClose} extra={<Button onClick={() => setFresh(true)}>New list</Button>} onSave={async (v) => { const l = lists!.find((x) => x.id === v.list)!; const have = (l.items as string[] | null) ?? []; await save.mutateAsync({ id: l.id, values: { items: [...have, ...ids.filter((x) => !have.includes(x))] } }); message.success(`Added to ${String(l.name)}`); onDone?.(); }}>
      {!lists ? <Skeleton active /> : <Form.Item name="list" label="List" rules={[required('List')]}><Choose options={lists.map((l) => ({ value: l.id, label: String(l.name) }))} /></Form.Item>}
    </FormDialog>
  );
}

interface Ready { language: string; not_translated: Array<{ id: string; name: string }>; text: Way; email: Way } interface Way { words: string; ok: boolean; reasons: string[]; waits: string | null }
type Method = 'text' | 'email' | 'print' | 'told'; const OK: Record<Method, string> = { text: 'Send text', email: 'Send email', print: 'Record and print', told: 'Record' };
/** What a member receives is shown before it goes. The rules for messages decide whether a text or an email may be sent. */
export function ShareDialog({ ids, member, episodeId, onClose, onDone }: { ids: string[]; member?: { id: string; name: string } | null; episodeId?: string | null; onClose: () => void; onDone?: () => void }) {
  const { message } = App.useApp(); const label = usePickLabel(); const [who, setWho] = useState<string | null>(member?.id ?? null); const [method, setMethod] = useState<Method>('print');
  const ready = useQuery({ queryKey: ['directory', 'share', who, ids], enabled: Boolean(who), retry: false, queryFn: () => act<Ready>('check_resource_share', { member_id: who, resource_ids: ids }) }); const way = method === 'text' || method === 'email' ? ready.data?.[method] : null;
  return (
    <FormDialog<{ member: string; method: Method }> wide title="Share with a member" about={member?.name} ok={OK[method]} disabled={!who || (way !== null && way?.ok !== true)} initial={{ method: 'print' }} onClose={onClose}
      onSave={async () => { const page = method === 'print' ? window.open('', '_blank') : null; try { const r = await act<{ id: string; waits: string | null }>('share_resources', { member_id: who, episode_id: episodeId ?? null, resource_ids: ids, method }); if (page) page.location.href = paperPath(r.id); message.success(method === 'text' ? r.waits ? `Text waits: ${r.waits}` : 'Text sent' : method === 'email' ? 'Email sent' : 'Recorded on the member’s timeline'); onDone?.(); } catch (e) { page?.close(); throw e; } }}>
      {!member && <Form.Item name="member" label="Member" rules={[required('Member')]}><LookupInput object="member" onChange={(v) => setWho((v as string | null) ?? null)} /></Form.Item>}
      <Form.Item name="method" label="Method" rules={[required('Method')]}><Choose options={[{ value: 'print', label: 'Print' }, { value: 'text', label: 'Text' }, { value: 'email', label: 'Email' }, { value: 'told', label: 'Told the member' }]} onChange={(v) => setMethod(v as Method)} /></Form.Item>
      <Notice of={[ready.error && { tone: 'bad', title: (ready.error as Error).message }, way && !way.ok && { tone: 'warn', title: method === 'text' ? 'A text cannot be sent' : 'An email cannot be sent', why: way.reasons.join(' ') },
        method !== 'told' && ready.data && ready.data.not_translated.length > 0 && { tone: 'info', title: `No ${label('language', ready.data.language)} translation: ${ready.data.not_translated.map((x) => x.name).join(', ')}`, why: 'The details go in English.' }]} />
      {way?.ok && <div className="rd-words" aria-label="Message">{way.words}</div>}{who && ready.isLoading && <Skeleton active title={false} paragraph={{ rows: 2 }} />}
    </FormDialog>
  );
}
