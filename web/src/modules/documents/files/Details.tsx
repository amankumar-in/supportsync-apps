// A file's details panel, as in Drive: what it is, where it belongs, every version, who opened or changed it, the
// records it is attached to, and its signature requests and sends.
import { DeleteOutlined, DownloadOutlined, RollbackOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Descriptions, Drawer, Empty, Form, Input, Select, Skeleton, Space, Switch, Tabs, Tag, Timeline, TreeSelect, Typography, Upload } from 'antd';
import { DatePicker } from '../../../platform/pickers';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { LookupInput } from '../../../platform/FieldInput';
import { downloadDocument, errorText, formatBytes, getDetail, patchDocument, uploadFile, type ActivityRow, type Folder } from '../api';
import { documentsKey, fileTypeLabel, needsReason, useRefreshDocuments, type Scope } from './data';
import { FileIcon } from './FileIcon';
import { folderTree } from './MoveDialog';
import { useReasonPrompt } from './reason';
import { DATE_FORMATS } from '../../../lib/dates-input';

const ACTIONS: Record<string, string> = {
  document_view: 'Opened', document_download: 'Downloaded', document_print: 'Printed', document_upload: 'Uploaded', document_new_version: 'New version uploaded', document_restore_version: 'Version restored',
  document_move: 'Moved', document_link: 'Linked to record', document_unlink: 'Unlinked from record', document_trash: 'Moved to trash', document_restore: 'Restored', document_share: 'Shared', document_sign_request: 'Signature requested', document_send: 'Sent',
  create: 'Added', update: 'Details updated', view: 'Opened',
};
const LINKABLE = ['member', 'episode', 'referral', 'authorization', 'claim', 'organization', 'contact'];
const recordPath = (object: string, id: string) => (object === 'referral' ? `/referrals/${id}` : `/o/${object}/${id}`);

export function Details({ id, onClose, folders, recordScope }: { id: string; onClose: () => void; folders: Folder[]; recordScope?: Scope['record'] }) {
  const { message } = App.useApp();
  const { can, picklist, option, personName, object: getObject } = useMeta();
  const client = useQueryClient();
  const refresh = useRefreshDocuments();
  const [ask, reasonDialog] = useReasonPrompt();
  const q = useQuery({ queryKey: [...documentsKey, 'detail', id], queryFn: () => getDetail(id) });
  const [tab, setTab] = useState('details');
  const activity = useQuery({ queryKey: [...documentsKey, 'activity', id], queryFn: () => api<{ activity: ActivityRow[] }>(`/api/documents/${id}/activity`).then((r) => r.activity), enabled: tab === 'activity' });
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [linkObject, setLinkObject] = useState('member');
  const [linkId, setLinkId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const d = q.data?.document;
  const editable = can('document.edit') && Boolean(d) && !d!.deleted_at;
  const locked = Boolean(d?.locked);

  useEffect(() => {
    if (!d) return;
    form.setFieldsValue({ name: d.name, category: d.category, description: d.description ?? '', tags: d.tags ?? [], folder_id: d.folder_id, sensitive: Boolean(d.sensitive), document_date: d.document_date ? dayjs(d.document_date) : null, expires_on: d.expires_on ? dayjs(d.expires_on) : null });
  }, [d, form]);

  const reload = async () => { await client.invalidateQueries({ queryKey: [...documentsKey, 'detail', id] }); await client.invalidateQueries({ queryKey: [...documentsKey, 'activity', id] }); await refresh(); };
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setProblem(null);
    try { await work(); void message.success(done); await reload(); return true; }
    catch (error) { setProblem(errorText(error)); return false; }
    finally { setBusy(false); }
  };
  const save = (values: Record<string, unknown>) => run(() => patchDocument(id, {
    name: String(values.name).trim(), category: values.category ?? null, description: String(values.description ?? '').trim() || null, tags: values.tags ?? [], folder_id: values.folder_id ?? null, sensitive: Boolean(values.sensitive),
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
  const details = !d ? null : (
    <>
      {locked && <Alert className="dx-alert" type="info" showIcon title="Locked" description={d.lock_reason ?? undefined} />}
      {d.deleted_at && <Alert className="dx-alert" type="warning" showIcon title={`In trash since ${formatDate(d.deleted_at)}`} />}
      <Form form={form} layout="vertical" requiredMark={false} disabled={!editable} onFinish={(values) => void save(values)}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={200} disabled={!editable || locked} /></Form.Item>
        <Form.Item name="category" label="Category"><Select allowClear placeholder="Category" options={(picklist('document_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        {!recordScope && <Form.Item name="folder_id" label="Folder"><TreeSelect allowClear treeDefaultExpandAll placeholder="Folder" treeData={folderTree(folders).map(function map(n): { value: string; title: string; children: ReturnType<typeof map>[] } { return { value: n.key, title: n.title, children: n.children.map(map) }; })} /></Form.Item>}
        <Form.Item name="description" label="Description"><Input.TextArea maxLength={4000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
        <Form.Item name="tags" label="Tags"><Select mode="tags" tokenSeparators={[',']} placeholder="Add tags" maxCount={30} /></Form.Item>
        <div className="dx-two">
          <Form.Item name="document_date" label="Document date"><DatePicker format={DATE_FORMATS} className="dx-wide" /></Form.Item>
          <Form.Item name="expires_on" label="Expiration date"><DatePicker format={DATE_FORMATS} className="dx-wide" /></Form.Item>
        </div>
        <Form.Item name="sensitive" label="Sensitive" valuePropName="checked" extra="A reason is required to open a sensitive document, and it is recorded."><Switch disabled={!editable || !can('phi.sensitive')} /></Form.Item>
        {editable && <Button type="primary" htmlType="submit" loading={busy}>Save</Button>}
      </Form>
      <Descriptions className="dx-facts" size="small" column={1} items={[
        { key: 'number', label: 'Number', children: d.number },
        { key: 'type', label: 'Type', children: `${fileTypeLabel(d)} · ${formatBytes(d.size)}${d.pages ? ` · ${d.pages} ${d.pages === 1 ? 'page' : 'pages'}` : ''}` },
        { key: 'version', label: 'Version', children: String(d.version) },
        ...(d.member_id ? [{ key: 'member', label: 'Member', children: <Link to={`/o/member/${d.member_id}`}>{d.member_name ?? 'Member'}</Link> }] : []),
        { key: 'owner', label: 'Owner', children: personName(d.owner_id ?? d.created_by) },
        { key: 'added', label: 'Date added', children: `${formatDateTime(d.created_at)}${d.source && d.source !== 'upload' ? ` · ${d.source === 'generated' ? 'generated' : d.source}` : ''}` },
        { key: 'changed', label: 'Date modified', children: formatDateTime(d.updated_at) },
        ...(d.signature_status ? [{ key: 'sig', label: 'Signature', children: option('signature_status', d.signature_status)?.label ?? d.signature_status }] : []),
        { key: 'sha', label: 'SHA-256', children: <Typography.Text code copyable className="dx-hash">{d.sha256}</Typography.Text> },
      ]} />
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
          }}><Button icon={<UploadOutlined />} loading={busy}>Upload new version</Button></Upload>
        </div>
      )}
      <ul className="dx-versions">
        {q.data.versions.map((v) => (
          <li key={v.id}>
            <div>
              <strong>Version {v.version}</strong>{v.version === d!.version && <Tag color="green" variant="filled" className="dx-current">Current</Tag>}
              <Typography.Text type="secondary" className="dx-block">{formatDateTime(v.created_at)} · {v.created_by_name ?? 'Unknown'} · {formatBytes(v.size)}</Typography.Text>
              {(v.note || v.restored_from) && <Typography.Text className="dx-block">{v.restored_from ? `Restored from version ${v.restored_from}. ` : ''}{v.note}</Typography.Text>}
            </div>
            <Space size={4}>
              <Button size="small" icon={<DownloadOutlined />} aria-label={`Download version ${v.version}`} onClick={() => void download(v.version)} />
              {editable && !locked && v.version !== d!.version && <Button size="small" icon={<RollbackOutlined />} loading={busy} onClick={() => void run(() => api(`/api/documents/${id}/versions/${v.version}/restore`, { json: {} }), `Version ${v.version} restored.`)}>Restore</Button>}
            </Space>
          </li>
        ))}
      </ul>
    </>
  );

  const links = !q.data ? null : (
    <>
      {q.data.links.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No linked records" /> : (
        <ul className="dx-links">
          {q.data.links.map((l) => (
            <li key={`${l.object}-${l.record_id}`}>
              <span><Typography.Text type="secondary">{l.label}</Typography.Text> {can(`${l.object}.view`) ? <Link to={recordPath(l.object, l.record_id)}>{l.name}</Link> : l.name}</span>
              {editable && <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Unlink from ${l.name}`} loading={busy} onClick={() => void run(() => api(`/api/documents/${id}/links/${l.object}/${l.record_id}`, { method: 'DELETE' }), 'Unlinked from record.')} />}
            </li>
          ))}
        </ul>
      )}
      {editable && linkable.length > 0 && (
        <div className="dx-link-add">
          <Typography.Text strong>Link to record</Typography.Text>
          <Select value={linkObject} onChange={(value) => { setLinkObject(value); setLinkId(null); }} options={linkable.map((key) => ({ value: key, label: getObject(key)!.label }))} aria-label="Record type" />
          <LookupInput key={linkObject} object={linkObject} value={linkId ?? undefined} onChange={(value) => setLinkId(value ?? null)} placeholder={`Search ${getObject(linkObject)?.plural.toLowerCase() ?? 'records'}`} />
          <Button type="primary" disabled={!linkId} loading={busy} onClick={() => void run(() => api(`/api/documents/${id}/links`, { json: { object: linkObject, record_id: linkId } }), 'Linked.').then((ok) => { if (ok) setLinkId(null); })}>Link</Button>
        </div>
      )}
      {(q.data.requests.length > 0 || q.data.sends.length > 0) && (
        <>
          <Typography.Title level={5} className="dx-sub">Signature requests and sends</Typography.Title>
          <ul className="dx-links">
            {q.data.requests.map((r) => <li key={r.id}><span><Typography.Text type="secondary">Signature request</Typography.Text> <Link to={`/documents/signing/${r.id}`}>{r.number} {r.title}</Link></span><Tag variant="filled">{option('signature_request_status', r.status)?.label ?? r.status}</Tag></li>)}
            {q.data.sends.map((s) => <li key={s.id}><span><Typography.Text type="secondary">Sent</Typography.Text> {s.destination} · {formatDateTime(s.sent_at)} · version {s.document_version}</span><Tag variant="filled">{s.status}</Tag></li>)}
          </ul>
        </>
      )}
    </>
  );

  return (
    <Drawer open onClose={onClose} size="large" title={d ? <span className="dx-drawer-title"><FileIcon doc={d} /> {d.name}</span> : 'Details'} extra={d && <Button icon={<DownloadOutlined />} onClick={() => void download()}>Download</Button>}>
      {q.isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : q.error || !d ? <Alert type="error" showIcon title="Document could not be opened" description={errorText(q.error)} /> : (
        <>
          {problem && <Alert className="dx-alert" type="error" showIcon closable onClose={() => setProblem(null)} title={problem} />}
          <Tabs activeKey={tab} onChange={setTab} items={[
            { key: 'details', label: 'Details', children: details },
            { key: 'versions', label: `Versions (${q.data!.versions.length})`, children: versions },
            { key: 'links', label: `Linked records (${q.data!.links.length})`, children: links },
            { key: 'activity', label: 'Activity', children: activity.isLoading ? <Skeleton active /> : (
              <Timeline className="dx-activity" items={(activity.data ?? []).map((a) => ({ key: a.id, content: <><Typography.Text>{a.summary ?? ACTIONS[a.action] ?? a.action}</Typography.Text><br /><Typography.Text type="secondary">{a.user_name ?? 'System'} · {formatDateTime(a.at)}{a.reason ? ` · Reason: ${a.reason}` : ''}</Typography.Text></> }))} />
            ) },
          ]} />
        </>
      )}
      {reasonDialog}
    </Drawer>
  );
}
