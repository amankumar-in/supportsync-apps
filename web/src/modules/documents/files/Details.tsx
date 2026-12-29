// A file's details panel, as in Drive: what it is, where it belongs, every version, who opened or changed it, the
// records it is attached to, and its signature requests and sends.
import { recordPath as pageOfRecord } from '../../../platform/FieldValue';
import { ProofLink } from '../../planforms/ProofFields';
import { useSensitiveTags } from '../../../platform/SensitiveTags';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Dropdown, Form, Input, InputNumber, Modal, Select, Skeleton, Switch, Tabs, Timeline, TreeSelect, Typography, Upload } from 'antd';
import { DatePicker } from '../../../platform/pickers';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { correctForm } from '../../planforms/api';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { FieldInput, LookupInput } from '../../../platform/FieldInput';
import { StartSigningButton } from '../sign/StartSigning';
import { act, downloadDocument, errorText, formatBytes, getDetail, patchDocument, uploadFile, type ActivityRow, type Folder } from '../api';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { Facts, Notice, Nothing, Status } from '../../../ui/Page';
import { Comments } from './Comments';
import { SendDialog } from './Send';
import { ShareDialog } from './Share';
import type { PageMode } from './Pages';
import { later } from '../../../lib/ahead';
import { count, documentsKey, fileTypeLabel, needsReason, useRefreshDocuments, type Scope } from './data';
import { FileIcon } from './FileIcon';
import { useMisfiled } from './Misfiled';
import { folderTree } from './MoveDialog';
import { useReasonPrompt } from './reason';
import { DATE_FORMATS } from '../../../lib/dates-input';

const PageTools = later(() => import('./Pages'), 'PageTools');

const ACTIONS: Record<string, string> = {
  document_view: 'Opened', document_download: 'Downloaded', document_print: 'Printed', document_upload: 'Uploaded', document_new_version: 'New version uploaded', document_restore_version: 'Version restored',
  document_move: 'Moved', security_event: 'Security event', document_link: 'Linked to record', document_unlink: 'Unlinked from record', document_trash: 'Moved to trash', document_restore: 'Restored', document_share: 'Shared', document_sign_request: 'Signature requested', document_send: 'Sent',
  create: 'Added', update: 'Details updated', view: 'Opened',
};
const LINKABLE = ['member', 'episode', 'referral', 'authorization', 'claim', 'organization', 'contact'];
const recordPath = (object: string, id: string) => (object === 'referral' ? `/referrals/${id}` : pageOfRecord(object, id));

export function Details({ id, onClose, folders, recordScope, initialTab, onMade }: { id: string; onClose: () => void; folders: Folder[]; recordScope?: Scope['record']; initialTab?: string; /** A new document made here (a redacted or marked copy). */ onMade?: (id: string) => void }) {
  const { message, modal } = App.useApp();
  const { can, picklist, option, personName, object: getObject } = useMeta();
  const client = useQueryClient();
  const refresh = useRefreshDocuments();
  const [ask, reasonDialog] = useReasonPrompt();
  const q = useQuery({ queryKey: [...documentsKey, 'detail', id], queryFn: () => getDetail(id) });
  const [tab, setTab] = useState(initialTab ?? 'details');
  const [sharing, setSharing] = useState(false);
  const [sending, setSending] = useState<'record' | 'fax' | null>(null);
  const [pages, setPages] = useState<PageMode | null>(null);
  const [locking, setLocking] = useState(false);
  const navigate = useNavigate();
  const [correcting, setCorrecting] = useState(false);
  const [hours, setHours] = useState<number | null>(8);
  const activity = useQuery({ queryKey: [...documentsKey, 'activity', id], queryFn: () => api<{ activity: ActivityRow[] }>(`/api/documents/${id}/activity`).then((r) => r.activity), enabled: tab === 'activity' });
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [linkObject, setLinkObject] = useState('member');
  const [linkId, setLinkId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const d = q.data?.document;
  const lock = q.data?.lock ?? null;
  const me = useMeta().meta.user.id;
  const phone = useSize() === 'phone';
  const heldByOther = Boolean(lock && lock.user_id !== me);
  const writer = q.data?.level === 'editor' || q.data?.level === 'manager';
  const editable = can('document.edit') && Boolean(d) && !d!.deleted_at && writer && !heldByOther;
  const locked = Boolean(d?.locked);

  const custom = (getObject('document')?.fields ?? []).filter((f) => f.custom);
  useEffect(() => {
    if (!d) return;
    form.setFieldsValue({ custom: d.custom ?? {}, name: d.name, category: d.category, description: d.description ?? '', tags: d.tags ?? [], folder_id: d.folder_id, sensitive: Boolean(d.sensitive), document_date: d.document_date ? dayjs(d.document_date) : null, expires_on: d.expires_on ? dayjs(d.expires_on) : null });
  }, [d, form]);

  const reload = async () => { await client.invalidateQueries({ queryKey: [...documentsKey, 'detail', id] }); await client.invalidateQueries({ queryKey: [...documentsKey, 'activity', id] }); await refresh(); };
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setProblem(null);
    try { await work(); void message.success(done); await reload(); return true; }
    catch (error) { setProblem(errorText(error)); return false; }
    finally { setBusy(false); }
  };
  const save = (values: Record<string, unknown>) => run(() => patchDocument(id, {
    name: String(values.name).trim(), category: values.category ?? null, description: String(values.description ?? '').trim() || null, tags: values.tags ?? [], folder_id: values.folder_id ?? null, sensitive: Boolean(values.sensitive), ...(custom.length ? { custom: values.custom ?? {} } : {}),
    document_date: values.document_date ? (values.document_date as dayjs.Dayjs).format('YYYY-MM-DD') : null, expires_on: values.expires_on ? (values.expires_on as dayjs.Dayjs).format('YYYY-MM-DD') : null,
  }), 'Saved.');
  const download = async (version?: number) => {
    try { await downloadDocument(id, { version }); }
    catch (error) {
      if (!needsReason(error)) { void message.error(errorText(error)); return; }
      const reason = await ask(`“${d?.name ?? 'This document'}”`);
      if (reason) await downloadDocument(id, { version, reason }).catch((e: unknown) => void message.error(errorText(e)));
    }
  };

  const linkable = LINKABLE.filter((key) => getObject(key) && can(`${key}.view`));
  const verify = () => act<{ ok: boolean; versions: Array<{ version: number; ok: boolean }>; signatures: { ok?: boolean; valid?: boolean } | null }>('verify_document', { document_id: id }).then((r) => {
    const signed = r.signatures ? (r.signatures.ok ?? r.signatures.valid) !== false : true;
    const same = r.ok && signed;
    modal[same ? 'success' : 'error']({ title: same ? `Nothing has changed since it was ${d?.kind === 'signed' ? 'signed' : 'added'}` : 'Something has changed. Do not rely on this document, and tell your administrator.', content: same ? undefined : r.ok ? 'Technical details: the signing record does not match.' : `Technical details: version ${r.versions.filter((v) => !v.ok).map((v) => v.version).join(', ')} of the stored file has changed.` });
  }, (error: unknown) => void message.error(errorText(error)));
  const setLock = (kind: 'lock' | 'checkout', forHours: number | null) => run(() => act('lock_document', { document_id: id, kind, hours: forHours }), kind === 'lock' ? 'Document locked' : 'Checked out').then((ok) => { if (ok) setLocking(false); });
  // A plan form's final copy is never changed: a correction is a new version of the form, made from here or from the form.
  const planForm = q.data?.planForm;
  const correctable = planForm && can('plan_form.edit') && ['finalized', 'sent', 'acknowledged', 'rejected'].includes(planForm.status);
  const correct = async ({ reason }: { reason: string }) => {
    setBusy(true); setProblem(null);
    try {
      const made = planForm!.by_hand ? await act<{ id: string }>('correct_plan_form_by_hand', { form_id: planForm!.id, reason }) : await correctForm(planForm!.id, reason);
      setCorrecting(false); navigate(`/plan-forms/${made.id}`);
    } catch (error) { setProblem(errorText(error)); setCorrecting(false); }
    finally { setBusy(false); }
  };
  const isPdf = d?.mime === 'application/pdf';
  const sensitive = useSensitiveTags('document', d && !d.deleted_at ? { id, memberId: d.member_id, tags: d.sensitive_tags } : null);
  const misfiled = useMisfiled(() => { void reload(); onClose(); });
  const tools = !d ? [] : d.deleted_at ? misfiled.items(d) : [
    can('document.create') && isPdf && { key: 'arrange', label: 'Arrange pages', onClick: () => setPages('arrange') },
    can('document.create') && isPdf && { key: 'mark', label: 'Mark up', onClick: () => setPages('mark') },
    can('document.create') && isPdf && { key: 'redact', label: 'Redact', onClick: () => setPages('redact') },
    can('document_send.create') && { key: 'send', label: 'Record submission', onClick: () => setSending('record') },
    can('document_send.create') && isPdf && { key: 'fax', label: 'Send by fax', onClick: () => setSending('fax') },
    lock && (lock.user_id === me || can('setup.customize')) && { key: 'unlock', label: lock.kind === 'checkout' ? 'Check in' : 'Unlock', onClick: () => void run(() => act('unlock_document', { document_id: id }), lock.kind === 'checkout' ? 'Checked in' : 'Unlocked') },
    ...misfiled.items(d), ...sensitive.items, { key: 'verify', label: 'Check for changes', onClick: () => void verify() },
  ].filter((x): x is { key: string; label: string; onClick: () => void } => Boolean(x));

  const details = !d ? null : (
    <>
      {sensitive.dialog}
      <Notice of={[
        planForm && { tone: 'info', title: `Final copy of a plan form, version ${planForm.version}`, why: planForm.edition ? `Edition ${planForm.edition}` : undefined, action: <><Button size="small" onClick={() => navigate(`/plan-forms/${planForm.id}`)}>Open form</Button>{correctable && <Button size="small" onClick={() => setCorrecting(true)}>Correct this form</Button>}</> },
        q.data!.newer && { tone: 'info', title: `Replaced by ${q.data!.newer.name}`, action: <Button size="small" onClick={() => onMade?.(q.data!.newer!.id)}>Open</Button> },
        d.mismatch && { tone: 'bad', title: 'This file failed its integrity check', why: 'Stop and tell your administrator before using it.' },
        d.error_at ? { tone: 'warn', title: `Entered in error, ${formatDate(d.error_at)}`, why: 'It stays with its record.', action: d.error_object && d.error_record_id && <Button size="small" onClick={() => navigate(`/entered-in-error/${d.error_object}/${d.error_record_id}`)}>Open record</Button> } : d.deleted_at && { tone: 'warn', title: `In trash since ${formatDate(d.deleted_at)}` },
        lock && { tone: heldByOther ? 'warn' : 'info', title: `${lock.kind === 'checkout' ? 'Checked out' : 'Locked'} by ${lock.user_id === me ? 'you' : lock.name ?? 'another user'}${lock.until ? ` until ${formatDateTime(lock.until)}` : ''}` },
        locked && { tone: 'info', title: 'Locked record', why: d.lock_reason },
      ]} />
      <Form form={form} layout="vertical" disabled={!editable} onFinish={(values) => void save(values)}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={200} disabled={!editable || locked} /></Form.Item>
        <Form.Item name="category" label="Category"><Select allowClear placeholder="Category" options={(picklist('document_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        {!recordScope && <Form.Item name="folder_id" label="Folder"><TreeSelect allowClear treeDefaultExpandAll placeholder="Folder" treeData={folderTree(folders).map(function map(n): { value: string; title: string; children: ReturnType<typeof map>[] } { return { value: n.key, title: n.title, children: n.children.map(map) }; })} /></Form.Item>}
        <Form.Item name="description" label="Description"><Input.TextArea maxLength={4000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
        <Form.Item name="tags" label="Tags"><Select mode="tags" tokenSeparators={[',']} placeholder="Add tags" maxCount={30} /></Form.Item>
        <div className="dx-two">
          <Form.Item name="document_date" label="Document date"><DatePicker format={DATE_FORMATS} className="ss-full" /></Form.Item>
          <Form.Item name="expires_on" label="Expiration date"><DatePicker format={DATE_FORMATS} className="ss-full" /></Form.Item>
        </div>
        {custom.map((field) => <Form.Item key={field.key} name={['custom', field.key]} label={field.label}><FieldInput field={field} /></Form.Item>)}
        <Form.Item name="sensitive" label="Sensitive" valuePropName="checked" extra="A reason is required to open a sensitive document, and it is recorded."><Switch disabled={!editable || !can('phi.sensitive')} /></Form.Item>
        {editable && <Button type="primary" htmlType="submit" loading={busy}>Save</Button>}
      </Form>
      <div className="dx-facts"><Facts items={[
        ['Number', d.number],
        ['Type', `${fileTypeLabel(d)} · ${formatBytes(d.size)}${d.pages ? ` · ${count(d.pages, 'page')}` : ''}`],
        ['Version', String(d.version)],
        d.member_id && ['Member', <Link to={`/o/member/${d.member_id}`}>{d.member_name ?? 'Member'}</Link>],
        ['Owner', personName(d.owner_id ?? d.created_by)],
        ['Date added', formatDateTime(d.created_at)],
        ['Date modified', formatDateTime(d.updated_at)],
        d.signature_status && ['Signature', option('signature_status', d.signature_status)?.label ?? d.signature_status],
        ['SHA-256 hash', <Typography.Text code copyable className="dx-hash">{d.sha256}</Typography.Text>],
      ]} /></div>
    </>
  );

  const versions = !q.data ? null : (
    <>
      {editable && !locked && (
        <div className="dx-new-version">
          <Input placeholder="Version note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} aria-label="Version note" />
          <Upload showUploadList={false} customRequest={({ file, onSuccess, onError }) => {
            setBusy(true); setProblem(null);
            uploadFile(`/api/documents/${id}/versions`, file as File, note.trim() ? { note: note.trim() } : {}, () => undefined).done
              .then(async (r) => { setNote(''); void message.success('New version uploaded.'); await reload(); onSuccess?.(r); })
              .catch((e: unknown) => { setProblem(errorText(e)); onError?.(e as Error); }).finally(() => setBusy(false));
          }}><Button icon={<Icon name="upload" />} loading={busy}>Upload new version</Button></Upload>
        </div>
      )}
      <ul className="dx-versions">
        {q.data.versions.map((v) => (
          <li key={v.id}>
            <div>
              <b>Version {v.version}</b> {v.version === d!.version && <Status tone="good">Current</Status>}
              <small>{formatDateTime(v.created_at)} · {v.created_by_name ?? 'Unknown'} · {formatBytes(v.size)}</small>
              {(v.note || v.restored_from) && <small>{v.restored_from ? `Restored from version ${v.restored_from}. ` : ''}{v.note}</small>}
            </div>
            <span className="dx-actions l-m0">
              {can('feature.print') && <Button size="small" icon={<Icon name="download" />} aria-label={`Download version ${v.version}`} onClick={() => void download(v.version)} />}
              {editable && !locked && v.version !== d!.version && <Button size="small" loading={busy} onClick={() => void run(() => api(`/api/documents/${id}/versions/${v.version}/restore`, { json: {} }), `Version ${v.version} restored`)}>Restore</Button>}
              {editable && !locked && can('document.delete') && v.version !== d!.version && <Button size="small" icon={<Icon name="trash" />} aria-label={`Delete version ${v.version}`} onClick={() => modal.confirm({ title: `Delete version ${v.version}?`, content: 'It is removed for good. The current version stays.', okText: 'Delete version', okButtonProps: { danger: true }, onOk: () => run(() => act('delete_document_version', { document_id: id, version: v.version }), 'Version deleted') })} />}
            </span>
          </li>
        ))}
        {q.data.earlier.map((c) => (
          <li key={c.id}>
            <div><b>{d!.kind === 'signed' ? 'Unsigned original' : 'Earlier copy'}</b> <small>{c.number} · {formatDateTime(c.created_at)}</small></div>
            <span className="dx-actions l-m0"><Button size="small" onClick={() => onMade?.(c.id)}>Open</Button></span>
          </li>
        ))}
      </ul>
    </>
  );

  const links = !q.data ? null : (
    <>
      {q.data.links.length === 0 ? <Nothing title="No linked records" /> : (
        <ul className="dx-links">
          {q.data.links.map((l) => (
            <li key={`${l.object}-${l.record_id}`}>
              <span><small>{l.label}</small> {can(`${l.object}.view`) ? <Link to={recordPath(l.object, l.record_id)}>{l.name}</Link> : l.name}</span>
              {editable && <Button size="small" type="text" icon={<Icon name="close" />} aria-label={`Unlink from ${l.name}`} loading={busy} onClick={() => void run(() => api(`/api/documents/${id}/links/${l.object}/${l.record_id}`, { method: 'DELETE' }), 'Unlinked from record.')} />}
            </li>
          ))}
        </ul>
      )}
      {editable && linkable.length > 0 && (
        <div className="l-grid l-g8 ss-gap-top">
          <b>Link to record</b>
          <Select value={linkObject} onChange={(value) => { setLinkObject(value); setLinkId(null); }} options={linkable.map((key) => ({ value: key, label: getObject(key)!.label }))} aria-label="Record type" />
          <LookupInput key={linkObject} object={linkObject} value={linkId ?? undefined} onChange={(value) => setLinkId(value ?? null)} placeholder={`Search ${getObject(linkObject)?.plural.toLowerCase() ?? 'records'}`} />
          <Button type="primary" disabled={!linkId} loading={busy} onClick={() => void run(() => api(`/api/documents/${id}/links`, { json: { object: linkObject, record_id: linkId } }), 'Linked.').then((ok) => { if (ok) setLinkId(null); })}>Link</Button>
        </div>
      )}
      {(q.data.requests.length > 0 || q.data.sends.length > 0) && (
        <>
          <h3 className="dx-sub">Signature requests and sends</h3>
          <ul className="dx-links">
            {q.data.requests.map((r) => <li key={r.id}><span><small>Signature request</small> <Link to={`/documents/signing/${r.id}`}>{r.number} {r.title}</Link></span><Status tone="info">{option('signature_status', r.status)?.label ?? r.status}</Status></li>)}
            {q.data.sends.map((s) => <li key={s.id}><span><small>Sent</small> {s.destination} · {formatDateTime(s.sent_at)} · version {s.document_version}{s.ack_reference ? ` · ${s.ack_reference}` : ''}{s.proof_document_id && <ProofLink id={s.proof_document_id} label="Receipt" />}</span><Status tone="info">{option('send_status', s.status)?.label ?? s.status}</Status></li>)}
          </ul>
        </>
      )}
    </>
  );

  // On a phone the header keeps the name of the file, and its actions stand under it.
  const more = d && <Dropdown trigger={['click']} menu={{ items: phone ? [...(can('feature.print') ? [{ key: 'download', label: 'Download', onClick: () => void download() }] : []), ...tools] : tools }}><Button type={phone ? 'text' : 'default'} icon={<Icon name="more" />} aria-label="More actions" /></Dropdown>;
  const actions = d && (
    <span className={phone ? 'dx-actions dx-start l-m0' : 'dx-actions l-m0'}>
      {!phone && more}
      {!d.deleted_at && isPdf && !locked && <StartSigningButton documentId={id} documentName={d.name} memberId={d.member_id} />}
      {!phone && can('feature.print') && <Button icon={<Icon name="download" />} onClick={() => void download()}>Download</Button>}
      {!d.deleted_at && can('document.edit') && <Button icon={<Icon name="addPerson" />} onClick={() => setSharing(true)}>Share</Button>}
      {phone && more}
    </span>
  );

  return (
    <Drawer open onClose={onClose} size="large" title={d ? <span className="dx-drawer-title l-mid l-flex l-g8 l-min0"><FileIcon doc={d} /> <span>{d.name}</span></span> : 'Details'}
      extra={!phone && actions}>
      {q.isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : q.error || !d ? <Unreachable id={id} why={errorText(q.error)} retry={() => void q.refetch()} /> : (
        <>
          {phone && <div className="ss-gap-bottom">{actions}</div>}
          {problem && <p className="dx-problem" role="alert">{problem}</p>}
          <Tabs activeKey={tab} onChange={setTab} tabBarGutter={phone ? 16 : undefined} items={[
            { key: 'details', label: 'Details', children: details },
            { key: 'comments', label: 'Comments', children: <Comments id={id} editable={q.data!.level !== 'viewer' && !d.deleted_at} /> },
            { key: 'versions', label: phone && q.data!.versions.length + q.data!.earlier.length < 2 ? 'Versions' : `Versions (${q.data!.versions.length + q.data!.earlier.length})`, children: versions },
            { key: 'links', label: phone ? (q.data!.links.length ? `Links (${q.data!.links.length})` : 'Links') : `Linked records (${q.data!.links.length})`, children: links },
            ...(can('audit.view') || (d.owner_id ?? d.created_by) === me ? [{ key: 'activity', label: 'Activity', children: activity.isLoading ? <Skeleton active /> : (
              <Timeline className="l-mt8" items={(activity.data ?? []).map((a) => ({ key: a.id, content: <><span>{a.summary ?? ACTIONS[a.action] ?? a.action}</span><br /><small>{a.user_name ?? 'System'} · {formatDateTime(a.at)}{a.reason ? ` · Reason: ${a.reason}` : ''}</small></> }))} />
            ) }] : []),
          ]} />
        </>
      )}
      {sharing && d && <ShareDialog target={{ type: 'file', id, name: d.name }} onClose={() => { setSharing(false); void reload(); }}
        /* Move leads to the Folder box of this panel, where a file is moved from here. */
        onMove={recordScope ? undefined : () => { setSharing(false); setTab('details'); window.setTimeout(() => (form.getFieldInstance('folder_id') as { focus?: () => void } | undefined)?.focus?.(), 300); }} />}
      {sending && d && <SendDialog key={sending} doc={d} mode={sending} onRecord={() => setSending('record')} onClose={() => { setSending(null); void reload(); }} />}
      {pages && d && <PageTools doc={d} mode={pages} onClose={(made) => { setPages(null); void reload(); if (made) onMade?.(made); }} />}
      <Modal open={locking} title="Lock" okText="Lock" confirmLoading={busy} onCancel={() => setLocking(false)} onOk={() => void setLock('lock', hours)}>
        <label className="l-grid l-g4 l-mb12">Unlocks after (hours)<InputNumber min={1} max={720} value={hours} onChange={setHours} placeholder="Until unlocked" /></label>
      </Modal>
      <Modal open={correcting} title="Correct this form" okText="Start correction" confirmLoading={busy} onCancel={() => setCorrecting(false)} okButtonProps={{ htmlType: 'submit', form: 'dx-correct' }} destroyOnHidden>
        <Form id="dx-correct" layout="vertical" requiredMark={false} onFinish={(values: { reason: string }) => void correct(values)}>
          <Form.Item name="reason" label="What is being corrected, and why" extra="The final copy stays as it is. The correction is a new version." rules={[{ required: true, whitespace: true, message: 'Say what is being corrected and why.' }]}><Input.TextArea autoFocus maxLength={1000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
        </Form>
      </Modal>
      {misfiled.dialog}
      {reasonDialog}
    </Drawer>
  );
}

/** A link to something the person cannot open. Nothing about it is told, not even whether it exists. */
function Unreachable({ id, why, retry }: { id: string; why: string; retry: () => void }) {
  const { message } = App.useApp();
  const [asked, setAsked] = useState(false);
  const ask = () => act('request_document_access', { target_type: 'file', target_id: id }).then(() => setAsked(true), (e: unknown) => void message.error(errorText(e)));
  return <Nothing title={asked ? 'Request sent' : why} action={asked ? undefined : <span className="dx-actions l-m0"><Button onClick={retry}>Try again</Button><Button type="primary" onClick={() => void ask()}>Request access</Button></span>} />;
}
