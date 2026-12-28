// What the member sees in Documents on the member website, chosen here by staff.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Modal, Select, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { Rows } from '../../ui/Cards';
import { Status } from '../../ui/Page';
import { Part } from './Part';

interface Doc { id: string; name: string; created_at: string; sensitive: boolean; shared_at: string | null; viewed_at: string | null; shared_by_name: string | null }

export function SharedDocuments({ memberId, canEdit }: { memberId: string; canEdit: boolean }) {
  const { message } = App.useApp();
  const q = useQuery({ queryKey: ['member-shared', memberId], queryFn: () => api<{ documents: Doc[] }>(`/api/members/${memberId}/portal/documents`), retry: false });
  const [adding, setAdding] = useState(false); const [pick, setPick] = useState<string>(); const [busy, setBusy] = useState(false);
  if (q.error) return null; // a role without documents sees no document section
  const all = q.data?.documents ?? [];
  const shared = all.filter((d) => d.shared_at);
  const share = async () => {
    setBusy(true);
    try {
      const r = await api<{ told: boolean; reasons: string[] }>(`/api/members/${memberId}/portal/documents/${pick}`, { method: 'PUT', json: {} });
      void message.success(r.told ? 'Shared. The member was told.' : `Shared. The member was not told: ${r.reasons[0] ?? 'it was shared before.'}`, 6);
      setAdding(false); setPick(undefined); await q.refetch();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not share.'); } finally { setBusy(false); }
  };
  const stop = async (d: Doc) => { try { await api(`/api/members/${memberId}/portal/documents/${d.id}`, { method: 'DELETE' }); await q.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } };
  return (
    <Part title="Papers the member can read" extra={canEdit && <Button type="link" onClick={() => setAdding(true)}>Share a document</Button>}>
      {shared.length === 0 ? <p className="l-quiet">No document is shared with the member yet.</p> : <Rows items={shared.map((d) => ({
        key: d.id, icon: 'file', tone: 'none', title: d.name, note: `Shared ${formatDate(d.shared_at)} by ${d.shared_by_name ?? 'SupportSync'}${d.sensitive ? '. Only the member sees it, not helpers' : ''}`, to: `/o/document/${d.id}`, end: d.viewed_at ? <Status tone="good">Opened</Status> : 'Not opened',
        actions: canEdit && <Button size="small" onClick={() => void stop(d)}>Stop sharing</Button>,
      }))} />}
      <Modal open={adding} title="Share a document" okText="Share" okButtonProps={{ disabled: !pick, loading: busy }} onOk={() => void share()} onCancel={() => { setAdding(false); setPick(undefined); }}>
        <label className="ps-block" htmlFor="ps-share">Document from this member’s record</label>
        <Select id="ps-share" className="ss-full" showSearch optionFilterProp="label" value={pick} onChange={setPick} options={all.filter((d) => !d.shared_at).map((d) => ({ value: d.id, label: `${d.name} · ${formatDateTime(d.created_at)}` }))} notFoundContent="No documents on this record" />
        <Typography.Paragraph type="secondary">The member can open and download it. They are told a new document is there, not what it is.</Typography.Paragraph>
      </Modal>
    </Part>
  );
}
