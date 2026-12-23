// What the member sees in Documents on the member website, chosen here by staff.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Modal, Select, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';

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
    <section className="ps-card" aria-label="Shared documents">
      <header className="ps-head"><Typography.Title level={5}>Shared documents</Typography.Title>{canEdit && <Button onClick={() => setAdding(true)}>Share a document</Button>}</header>
      {shared.length === 0 ? <Typography.Paragraph type="secondary">No shared documents</Typography.Paragraph> : (
        <ul className="ps-list">{shared.map((d) => (
          <li key={d.id}>
            <span><Link to={`/o/document/${d.id}`}><strong>{d.name}</strong></Link> · {d.shared_by_name} · {formatDate(d.shared_at)}{d.sensitive && <Tag>Member only</Tag>}</span>
            <span className="ps-actions">{d.viewed_at ? <Tag color="green" variant="filled">Opened</Tag> : <Tag variant="filled">Not opened</Tag>}{canEdit && <Button size="small" onClick={() => void stop(d)}>Stop sharing</Button>}</span>
          </li>
        ))}</ul>
      )}
      <Modal open={adding} title="Share a document" okText="Share" okButtonProps={{ disabled: !pick, loading: busy }} onOk={() => void share()} onCancel={() => { setAdding(false); setPick(undefined); }}>
        <label className="ps-block" htmlFor="ps-share">Document from this member’s record</label>
        <Select id="ps-share" className="ss-full" showSearch optionFilterProp="label" value={pick} onChange={setPick} options={all.filter((d) => !d.shared_at).map((d) => ({ value: d.id, label: `${d.name} · ${formatDateTime(d.created_at)}` }))} notFoundContent="No documents on this record" />
        <Typography.Paragraph type="secondary">The member can open and download it. They are told that something new is there, not what it is.</Typography.Paragraph>
      </Modal>
    </section>
  );
}
