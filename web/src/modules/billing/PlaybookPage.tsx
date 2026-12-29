// The denial playbook: for a payer's reason code, what the agency does about it and the words of its letter. An entry for one payer goes before the entry for all.
import { useOpened } from '../../lib/opened';
import { App, Button, Drawer, Form, Input, Select, Skeleton, Switch } from 'antd';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Status } from '../../ui/Page';
import { MergeEditor } from '../documents/merge/MergeEditor';
import { useAll, useBillingRefresh } from './data';
import { LETTER_FIELDS, LETTER_KINDS } from './followUpData';
import { count, errorText, FormError, label, LoadError, NoAccess, PickTag, placeError, required } from './shared';

interface Values { reason_code: string; payer_id?: string | null; category?: string | null; action: string; letter_kind?: string | null; letter?: string | null; active?: boolean }

/** The list, as the last tab of Denials and follow-up. It was a page of its own until 2026-12-26. */
export function Playbook() {
  const { can } = useMeta(); const allowed = can('denial_playbook.view'); const [text, setText] = useState(''); const [q, setQ] = useState(''); const [page, setPage] = useState(1); const [open, setOpen] = useState<{ id: string | null } | null>(null);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [text]);
  const list = useRecords('denial_playbook', { q: q || undefined, sort: [{ field: 'reason_code', dir: 'asc' }], page, pageSize: 50 }, allowed);
  if (!allowed) return <NoAccess what="see the playbook" />;
  return (
    <>
      {(q || text || (list.data?.total ?? 0) > 0) && <div className="ss-list-toolbar"><Input className="ss-list-search" allowClear prefix={<Icon name="search" />} placeholder="Search reason codes" aria-label="Search reason codes" value={text} onChange={(e) => setText(e.target.value)} /><span className="ss-toolbar-spacer" />{can('denial_playbook.create') && <Button type="primary" onClick={() => setOpen({ id: null })}>Add to playbook</Button>}</div>}
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load the playbook" /> : (
        <DataTable<RecordRow> opens={{ run: (r) => setOpen({ id: r.id }) }} rowKey="id" loading={list.isLoading} dataSource={list.data?.records ?? []} scroll={{ x: 'max-content' }} cards={['Payer', 'What to do', 'Letter']} locale={{ emptyText: <Nothing sign={q ? 'search' : 'file'} title={q ? 'Nothing found' : 'No playbook entries'} action={!q && can('denial_playbook.create') && <Button type="primary" onClick={() => setOpen({ id: null })}>Add to playbook</Button>}>{q ? undefined : 'An entry says what to do about a payer’s reason code and holds the words of the appeal letter.'}</Nothing> }} pagination={{ current: page, pageSize: 50, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (k) => count(k, 'entry', 'entries') }} columns={[
          { title: 'Reason code', key: 'c', render: (_, r) => <><b>{String(r.reason_code)}</b>{r.active === false && <> <Status tone="none">Off</Status></>}</> }, { title: 'Payer', key: 'p', render: (_, r) => label(r, 'payer_id', 'All payers') }, { title: 'Root cause', key: 'r', render: (_, r) => <PickTag list="denial_root_cause" value={r.category} /> },
          { title: 'What to do', key: 'a', render: (_, r) => <span className="bl-needs">{String(r.action ?? '')}</span> }, { title: 'Letter', key: 'l', render: (_, r) => (r.letter_kind ? <>{LETTER_KINDS.find((k) => k.value === r.letter_kind)?.label}{!r.letter && <span className="bl-under">Standard comment</span>}</> : 'None') },
        ]} />
      )}
      {open && <PlaybookPanel id={open.id} onClose={() => setOpen(null)} />}
    </>
  );
}

/** One entry. From a follow-up item it starts with the code and payer of that item. */
export function PlaybookPanel({ id, start, onClose }: { id: string | null; start?: Partial<Values>; onClose: () => void }) {
  const query = useRecord('denial_playbook', id ?? undefined); const r = query.data;
  if (id && !r) return <Drawer open size={640} onClose={onClose} title="Playbook entry">{query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : <Skeleton active />}</Drawer>;
  return <Entry record={r} start={start} onClose={onClose} />;
}
function Entry({ record: r, start, onClose }: { record?: RecordRow; start?: Partial<Values>; onClose: () => void }) {
  const { can, picklist } = useMeta(); const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const canSave = can(r ? 'denial_playbook.edit' : 'denial_playbook.create'); const asOpened = useOpened(r);
  const payers = (useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }, can('payer.view')).data ?? []).map((p) => ({ value: p.id, label: String(p.name) })); const causes = (picklist('denial_root_cause')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })); const kind = Form.useWatch('letter_kind', form);
  const close = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null); const json = { ...v, payer_id: v.payer_id ?? null, category: v.category ?? null, letter_kind: v.letter_kind || null, letter: v.letter_kind ? v.letter?.trim() || null : null };
    try { await api(r ? `/api/o/denial_playbook/${r.id}` : '/api/o/denial_playbook', { ...(r ? { method: 'PATCH' } : {}), json: r ? asOpened(json) : json }); refresh(); message.success(r ? 'Entry saved' : 'Added to the playbook'); onClose(); } catch (e) { setError(placeError(form as never, e)); } finally { setBusy(false); }
  };
  const remove = () => modal.confirm({ title: `Delete the entry for ${String(r!.reason_code)}?`, content: 'New denials with this reason get no steps from it.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/o/denial_playbook/${r!.id}`, { method: 'DELETE' }); refresh(); message.success('Entry deleted'); onClose(); } catch (e) { message.error(errorText(e)); } } });
  return (
    <Drawer open size={640} rootClassName="bl-phone-drawer" onClose={close} title={r ? `Reason code ${String(r.reason_code)}` : 'New playbook entry'} extra={r && can('denial_playbook.delete') ? <MoreActions label="More steps for this entry" items={[{ key: 'x', label: 'Delete', danger: true, onClick: remove }]} /> : undefined}
      footer={<div className="bl-dialog-foot"><span /><Button onClick={close}>{canSave ? 'Cancel' : 'Close'}</Button>{canSave && <Button type="primary" loading={busy} onClick={() => void save()}>{r ? 'Save' : 'Add entry'}</Button>}</div>}>
      <Form form={form} layout="vertical" requiredMark="optional" disabled={!canSave} initialValues={{ active: true, letter_kind: '', ...start, ...(r ? { reason_code: r.reason_code, payer_id: r.payer_id, category: r.category, action: r.action, letter_kind: r.letter_kind ?? '', letter: r.letter ?? '', active: r.active !== false } : {}) }}>
        <Form.Item name="reason_code" label="Reason code" extra="The payer’s adjustment reason or remark code, such as 197 or N130." rules={[required('Reason code')]}><Input maxLength={5} /></Form.Item>
        <Form.Item name="payer_id" label="Payer"><Select allowClear placeholder="All payers" options={payers} showSearch={searchBox(payers.length)} /></Form.Item>
        <Form.Item name="category" label="Root cause"><Select allowClear placeholder="Select" options={causes} showSearch={searchBox(causes.length)} /></Form.Item>
        <Form.Item name="action" label="What to do" rules={[required('What to do')]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={2000} /></Form.Item>
        <Form.Item name="letter_kind" label="Letter" required><Choose label="Letter" options={[{ value: '', label: 'None' }, ...LETTER_KINDS]} /></Form.Item>
        {kind && <Form.Item name="letter" label="Letter text" extra="The address, claim details and signature are added around it."><MergeEditor groups={LETTER_FIELDS} label="Letter text" disabled={!canSave} /></Form.Item>}
        <Form.Item name="active" label="In use" required valuePropName="checked"><Switch aria-label="In use" /></Form.Item>
      </Form>
      <FormError>{error}</FormError>
    </Drawer>
  );
}
