// A therapist's own psychotherapy notes, apart from the chart (CLIN-083). Only the author sees them. A release needs the
// member's authorization on record. Precedent: the psychotherapy notes of TherapyNotes and SimplePractice.
import { useMeta } from '../../../lib/meta';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Modal, Space } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { DateInput, LookupInput } from '../../../platform/FieldInput';
import { MoreActions, Nothing, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText, useToday } from '../api';

interface Note { id: string; member_id: string; member: string; session_date: string; body: string; authorization_recipient: string | null; authorization_signed_on: string | null; authorization_expires_on: string | null }
const KEY = ['psychotherapy-notes'];

export function PsychotherapyTab({ writing, onClose }: { writing: boolean; onClose: () => void }) {
  const today = useToday(); const [open, setOpen] = useState<Note | null>(null);
  const list = useQuery({ queryKey: KEY, queryFn: () => act<{ notes: Note[] }>('list_psychotherapy_notes', {}) });
  const notes = list.data?.notes ?? []; const chosen = open ? notes.find((n) => n.id === open.id) ?? open : null;
  return (
    <>
      {list.error ? <Nothing title="Could not load notes" action={<Button onClick={() => void list.refetch()}>Try again</Button>} />
        : !list.isPending && !notes.length ? <Nothing title="No psychotherapy notes">Only you can open your psychotherapy notes. They aren’t part of the chart.</Nothing>
        : (
          <DataTable<Note> opens={{ run: setOpen }} rowKey="id" size="middle" loading={list.isPending} dataSource={notes} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Session date']}
            columns={[
              { title: 'Member', key: 'member', render: (_, n) => <div className="nt-name"><strong>{n.member}</strong><span className="nt-clip">{n.body}</span></div> },
              { title: 'Session date', key: 'date', render: (_, n) => formatDate(n.session_date) },
              { title: 'Status', key: 'status', render: (_, n) => (n.authorization_signed_on && !(n.authorization_expires_on && n.authorization_expires_on < today) ? <Status tone="info">Release authorized</Status> : <Status tone="none">Only you</Status>) },
            ]} />
        )}
      {(writing || chosen) && <Editor key={chosen?.id ?? 'new'} note={writing ? null : chosen} onClose={() => { setOpen(null); onClose(); }} />}
    </>
  );
}

function Editor({ note, onClose }: { note: Note | null; onClose: () => void }) {
  const { can } = useMeta();
  const today = useToday(); const client = useQueryClient(); const { message, modal } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false);
  const [authorize, setAuthorize] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: KEY });
  const leave = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep writing', okButtonProps: { danger: true }, onOk: onClose }) : onClose());
  const save = async (v: { member_id: string; session_date: string; body: string }) => {
    setBusy(true);
    try { await act('save_psychotherapy_note', { ...(note ? { note_id: note.id } : {}), ...v }); await refresh(); void message.success('Note saved'); onClose(); } catch (e) {
      const field = e instanceof ApiError ? e.fields[0]?.path : undefined; if (field) form.setFields([{ name: field, errors: [errorText(e)] }]); else void message.error(errorText(e));
    } finally { setBusy(false); }
  };
  const release = async () => {
    try {
      const { note: n } = await act<{ note: Note }>('release_psychotherapy_note', { note_id: note!.id });
      const page = window.open('', '_blank'); if (!page) { void message.warning('Allow pop-ups to print the note.'); return; }
      page.document.title = 'Psychotherapy note';
      for (const [tag, text] of [['h1', 'Psychotherapy note'], ['p', `${n.member} · session of ${formatDate(n.session_date)}`], ['p', `Released to ${n.authorization_recipient} under an authorization signed ${formatDate(n.authorization_signed_on!)}`], ['pre', n.body]] as const) { const el = page.document.createElement(tag); el.textContent = text; if (tag === 'pre') el.className = 'nt-text'; page.document.body.appendChild(el); }
      page.print();
    } catch (e) { void message.error(errorText(e)); }
  };
  const remove = () => modal.confirm({ title: 'Delete this psychotherapy note?', content: 'It cannot be restored.', okText: 'Delete note', cancelText: 'Keep note', okButtonProps: { danger: true }, onOk: async () => { try { await act('delete_psychotherapy_note', { note_id: note!.id }); await refresh(); onClose(); } catch (e) { void message.error(errorText(e)); } } });
  return (
    <Drawer open onClose={leave} size={640} rootClassName="ss-form-drawer" title={note ? 'Psychotherapy note' : 'New psychotherapy note'}
      extra={note && <MoreActions items={[{ key: 'auth', label: 'Record authorization', onClick: () => setAuthorize(true) }, ...(note.authorization_signed_on ? [...(can('feature.print') ? [{ key: 'release', label: 'Print for release', onClick: () => void release() }] : [])] : []), { type: 'divider' as const }, { key: 'delete', label: 'Delete note', danger: true, onClick: remove }]} />}
      footer={<Space className="ss-modal-actions"><Button onClick={leave}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save note</Button></Space>}>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)} onValuesChange={() => setDirty(true)} initialValues={{ member_id: note?.member_id, session_date: note?.session_date ?? today, body: note?.body ?? '' }}>
        <Form.Item name="member_id" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><LookupInput object="member" initialLabel={note?.member} /></Form.Item>
        <Form.Item name="session_date" label="Session date" rules={[{ required: true, message: 'Session date is required.' }]}><DateInput /></Form.Item>
        <Form.Item name="body" label="Note" rules={[{ required: true, message: 'Note is required.' }]}><Input.TextArea autoSize={{ minRows: 10, maxRows: 24 }} maxLength={50000} /></Form.Item>
      </Form>
      {authorize && note && <Authorization note={note} onClose={() => setAuthorize(false)} onSaved={refresh} />}
    </Drawer>
  );
}

function Authorization({ note, onClose, onSaved }: { note: Note; onClose: () => void; onSaved: () => Promise<void> }) {
  const [form] = Form.useForm(); const { message } = App.useApp(); const [busy, setBusy] = useState(false);
  const save = async (v: { recipient: string; signed_on: string; expires_on?: string | null }) => {
    setBusy(true);
    try { await act('record_psychotherapy_authorization', { note_id: note.id, ...v, expires_on: v.expires_on ?? null }); await onSaved(); void message.success('Authorization recorded'); onClose(); } catch (e) {
      const field = e instanceof ApiError ? e.fields[0]?.path : undefined; if (field) form.setFields([{ name: field, errors: [errorText(e)] }]); else void message.error(errorText(e));
    } finally { setBusy(false); }
  };
  return (
    <Modal open title="Record authorization" okText="Record authorization" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)} initialValues={{ recipient: note.authorization_recipient ?? '', signed_on: note.authorization_signed_on ?? undefined, expires_on: note.authorization_expires_on ?? undefined }}>
        <Form.Item name="recipient" label="Recipient" rules={[{ required: true, message: 'Recipient is required.' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="signed_on" label="Date signed" rules={[{ required: true, message: 'Date signed is required.' }]}><DateInput /></Form.Item>
        <Form.Item name="expires_on" label="End date"><DateInput /></Form.Item>
      </Form>
    </Modal>
  );
}
