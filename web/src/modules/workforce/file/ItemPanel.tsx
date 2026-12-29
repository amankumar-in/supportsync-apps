// One item of a staff file: the paper itself, what is known of it, and for HR the decision. A reason to send it back is asked for in the same place.
import { App, Button, Drawer, Form, Input } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { act } from '../../../lib/act';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { DateInput, PicklistInput } from '../../../platform/FieldInput';
import { Facts, MoreActions } from '../../../ui/Page';
import { usePick } from '../people/helpers';
import { failure } from '../people/OfficialPage';
import { SavedFile } from '../people/SavedFile';
import { HEALTH, type FileItem, type StaffFileData } from './model';

export function ItemPanel({ item, file, onClose, onAdd, onEdit }: { item: FileItem; file: StaffFileData; onClose: () => void; /** The person adds a new one. */ onAdd: () => void; /** HR corrects what it filed. */ onEdit: () => void }) {
  const pick = usePick(); const { message } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const [form] = Form.useForm(); const [back, setBack] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const credential = item.kind === 'credential'; const r = item.facts;
  const hr = file.may.decide; const waits = hr && item.state === 'waiting'; const license = item.type === 'professional_license'; const health = HEALTH.includes(item.type ?? '');
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null);
    try {
      if (back) await act('send_back_file_item', { kind: item.kind, id: item.id, reason: v.reason }); else if (credential) await api(`/api/workforce/credentials/${item.id}/verify`, { json: { verified: true, source: v.source, expiry_date: v.expiry_date, license_type: v.license_type, license_standing: v.license_standing } }); else await act('accept_file_document', { id: item.id });
      await client.invalidateQueries(); void message.success(back ? 'Sent back' : 'Accepted'); onClose();
    } catch (e) { setProblem(failure(e)); setBusy(false); }
  };
  const main = back ? <Button type="primary" loading={busy} onClick={() => void save()}>Send back</Button> : waits ? <Button type="primary" loading={busy} onClick={() => void save()}>Accept</Button>
    : hr && item.state === 'decide' ? <Button type="primary" onClick={() => void navigate(`/o/staff_credential/${item.id}`)}>Open record</Button> : file.reader === 'worker' && ['returned', 'expired', 'missing', 'expiring'].includes(item.state) ? <Button type="primary" onClick={onAdd}>Add the new one</Button> : null;
  return (
    <Drawer open title={item.title} size={640} rootClassName="ss-form-drawer" onClose={onClose}
      footer={<>{problem && <p className="l-bad l-mb8" role="alert">{problem}</p>}<div className="l-mid l-flex l-g8">{hr && !back && <MoreActions items={[{ key: 'edit', label: 'Edit', onClick: onEdit }]} />}<span className="l-grow" />
        {back ? <Button disabled={busy} onClick={() => { setBack(false); setProblem(null); }}>Cancel</Button> : waits ? <Button onClick={() => setBack(true)}>Send back</Button> : <Button onClick={onClose}>Close</Button>}{main}</div></>}>
      <Facts items={[['Status', <span className={['expired', 'blocked'].includes(item.state) ? 'l-bad' : undefined}>{item.words}</span>], item.type && pick(credential ? 'wf_credential_type' : 'wf_document_category', item.type) !== item.title && ['Type', pick(credential ? 'wf_credential_type' : 'wf_document_category', item.type)],
          r?.number && ['Number', r?.number], r?.issued_by && ['Issued by', r?.issued_by], r?.license_type && ['License type', pick('wf_override_license', r?.license_type)], r?.license_standing && ['Standing', pick('wf_license_standing', r?.license_standing)],
          r?.done_on && ['Date it was done', formatDate(r?.done_on)], item.expires && ['Expires', formatDate(item.expires)], item.added_on && ['Added', formatDate(item.added_on)], r?.source && ['Checked against', r?.source], !item.document_id && !health && ['credential', 'document'].includes(item.kind) && item.added_on && ['File', 'None added'], item.hr_only !== undefined && hr && ['Who can open it', item.hr_only ? `HR and ${file.person.name}` : `HR, ${file.person.name} and their direct supervisor`]]} />
        {item.document_id && <SavedFile open path={`/api/workforce/staff/${file.person.user_id}/file/${item.document_id}`} name={item.file_name ?? item.title} mime={item.file_type ?? 'application/pdf'} />}
        {(back || (waits && credential)) && (
          <Form form={form} layout="vertical" className="l-mt12" preserve={false} initialValues={{ source: license ? undefined : health ? 'Date given by the person' : 'Copy in this file' }}>
            {back ? <Form.Item name="reason" label="What is wrong, and what to send instead" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 6 }} maxLength={300} autoFocus /></Form.Item> : <>
              {license && !r?.license_type && <Form.Item name="license_type" label="License type" rules={[{ required: true, message: 'License type is required.' }]}><PicklistInput picklist="wf_override_license" /></Form.Item>}
              {license && !r?.license_standing && <Form.Item name="license_standing" label="Standing" rules={[{ required: true, message: 'Standing is required.' }]}><PicklistInput picklist="wf_license_standing" /></Form.Item>}
              {license && !item.expires && <Form.Item name="expiry_date" label="Expiration date" rules={[{ required: true, message: 'Expiration date is required.' }]}><DateInput /></Form.Item>}
              <Form.Item name="source" label="Checked against" rules={[{ required: true, whitespace: true, message: 'Say what you checked it against.' }]}><Input maxLength={200} placeholder={license ? 'Website of the licensing board' : undefined} /></Form.Item>
            </>}
          </Form>
        )}
    </Drawer>
  );
}
