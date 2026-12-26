// Photographs a business card or a referral cover sheet and starts a new contact or lead with what it says. A person checks and saves it.
import { Button, Modal } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { RecordForm } from '../../platform/RecordForm';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { CameraShot } from '../cards/CameraShot';

interface Answer { values: Record<string, string>; unsure: string[]; organization: { id: string; name: string } | null }

export function ScanBusinessCard({ object }: { object: 'contact' | 'lead' }) {
  const { can, object: getObject } = useMeta(); const go = useNavigate(); const [open, setOpen] = useState(false); const [camera, setCamera] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [card, setCard] = useState<Answer | null>(null);
  if (!can(`${object}.create`)) return null;
  const def = getObject(object); const has = (key: string) => Boolean(def?.fields.some((f) => f.key === key));
  const read = async (file: File) => {
    setCamera(false); setBusy(true); setProblem(null);
    try { const body = new FormData(); body.append('photo', file, file.name); setCard(await api<Answer>('/api/crm/business-card', { method: 'POST', body })); setOpen(false); } catch (e) { setProblem(e instanceof Error ? e.message : 'The photo could not be read.'); } finally { setBusy(false); }
  };
  const defaults = (): Record<string, unknown> => {
    const { values: v, organization } = card!; const all: Record<string, unknown> = { ...v, ...(object === 'lead' ? { type: 'partner', phone: v.phone ?? v.mobile } : { organization_id: organization?.id, notes: v.company && !organization ? `Organization on the card: ${v.company}` : undefined }) };
    return Object.fromEntries(Object.entries(all).filter(([key, value]) => has(key) && value));
  };
  const unsure = (card?.unsure ?? []).map((key) => def?.fields.find((f) => f.key === key)?.label).filter(Boolean);
  return (
    <>
      <Button icon={<Icon name="camera" />} onClick={() => { setProblem(null); setOpen(true); }}>Scan business card</Button>
      <Modal title="Scan business card" open={open} width={480} onCancel={() => { setOpen(false); setCamera(false); }} footer={<Button onClick={() => { setOpen(false); setCamera(false); }}>Cancel</Button>} destroyOnHidden>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        {camera ? <CameraShot side="front" onShot={(f) => void read(f)} onFile={() => setCamera(false)} /> : (
          <div className="crm-scan l-grid l-g12">
            <Button type="primary" size="large" loading={busy} icon={<Icon name="camera" />} onClick={() => setCamera(true)}>{busy ? 'Reading the photo' : 'Use camera'}</Button>
            <label className={busy ? 'is-off' : ''}><input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f); }} />Choose photo</label>
          </div>
        )}
      </Modal>
      {card && <RecordForm object={object} open defaults={defaults()} defaultLabels={card.organization ? { organization_id: card.organization.name } : undefined} onClose={() => setCard(null)} onSaved={(r) => { setCard(null); void go(`/o/${object}/${r.id}`); }}
        notice={<Notice of={[{ tone: unsure.length ? 'warn' : 'info', title: unsure.length ? `Check ${unsure.join(', ').toLowerCase()}` : 'Check the values against the card' }]} />} />}
    </>
  );
}
