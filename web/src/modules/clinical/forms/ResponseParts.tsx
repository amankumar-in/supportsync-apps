// Parts beside one completed form: staff comments, and the private link for the member with its code and QR picture.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { Panel } from '../../../ui/Page';
import { cPost, errorText } from '../api';

export function Comments({ responseId }: { responseId: string }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['clinical', 'comments', responseId], queryFn: () => api<{ comments: Array<{ id: string; by_name: string; at: string; body: string }> }>(`/api/forms/responses/${responseId}/comments`) });
  const add = async () => {
    setBusy(true);
    try { await api('/api/actions/add_form_comment', { json: { response_id: responseId, body } }); setBody(''); void client.invalidateQueries({ queryKey: ['clinical', 'comments', responseId] }); }
    catch (e) { void message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Panel title="Comments of staff" className="cl-no-print">
      {(q.data?.comments ?? []).map((c) => <div key={c.id} className="cl-comment"><b>{c.by_name}</b><span>{formatDateTime(c.at)}</span><p>{c.body}</p></div>)}
      <Input.TextArea aria-label="Comment" placeholder="Add a comment" autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
      {body.trim() && <Button className="ss-gap-top" loading={busy} onClick={() => void add()}>Add comment</Button>}
    </Panel>
  );
}

export interface Made { url: string; code?: string | null; qr?: string }
/** A link as text to copy and as a QR picture, with its code where the form asks for one. */
export function LinkBox({ made }: { made: Made }) {
  const { message } = App.useApp();
  return (
    <div className="cl-linkbox">
      <Input.Search readOnly aria-label="Link" value={made.url} enterButton="Copy" onSearch={() => { void navigator.clipboard.writeText(made.url).then(() => message.success('Link copied'), () => message.error('Could not copy. Select the link and copy it.')); }} />
      {made.code && <div className="cl-code-shown">Code <b className="ss-num">{made.code}</b></div>}
      {made.qr && <img src={`data:image/svg+xml;utf8,${encodeURIComponent(made.qr)}`} alt="QR code of the link" />}
    </div>
  );
}
export async function withQr(path: string, code?: string | null): Promise<Made> {
  const url = `${location.origin}${path}`;
  const { svg } = await api<{ svg: string }>('/api/forms/qr', { json: { url } });
  return { url, code, qr: svg };
}

export function SendDialog({ responseId, onClose }: { responseId: string; onClose: () => void }) {
  const { message } = App.useApp();
  const [days, setDays] = useState(7);
  const [made, setMade] = useState<Made | null>(null);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try { const r = await cPost<{ path: string; code: string | null }>(`/responses/${responseId}/member-link`, { days }); setMade(await withQr(r.path, r.code)); }
    catch (e) { void message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title="Send to member" onCancel={onClose} destroyOnHidden footer={made ? <Button onClick={onClose}>Close</Button> : [<Button key="c" onClick={onClose}>Cancel</Button>, <Button key="l" type="primary" loading={busy} onClick={() => void make()}>Create link</Button>]}>
      {made ? <LinkBox made={made} /> : <label className="cl-send-days">Link expires in<Select aria-label="Link expires in" value={days} onChange={setDays} options={[1, 3, 7, 14, 30].map((d) => ({ value: d, label: `${d} ${d === 1 ? 'day' : 'days'}` }))} /></label>}
    </Modal>
  );
}
