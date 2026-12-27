// The member's insurance: what is on file, the last answer from the plan, and a photo of a new card for staff to review.
import { useTyped } from '../lib/typed';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input } from 'antd';
import { useRef, useState } from 'react';
import { papi } from './api';
import { longDate, usePortal } from './context';
import { Loading, Trouble } from './pages';
import { Card } from './parts';
import { say } from './say';

interface Coverage { id: string; payer: string | null; plan: string | null; member_number: string | null; starts: string | null; ends: string | null; checked_on: string | null; active: boolean | null }
interface Insurance { available: boolean; coverage: Coverage[]; waiting: Array<{ id: string; sent_at: string }> }

function PhotoPick({ label, file, onPick }: { label: string; file: File | null; onPick: (f: File | null) => void }) {
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <input ref={input} type="file" accept="image/jpeg,image/png" hidden aria-label={label} onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
      <Button size="large" onClick={() => input.current?.click()}>{file ? `${label}: ${file.name}` : label}</Button>
    </>
  );
}

export function InsurancePage() {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const q = useQuery({ queryKey: ['portal-coverage'], queryFn: () => papi<Insurance>('/api/portal/coverage') });
  const [front, setFront] = useState<File | null>(null); const [back, setBack] = useState<File | null>(null);
  const [note, setNote] = useState(''); useTyped('insurance', note, setNote); const [busy, setBusy] = useState(false);
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  if (!q.data.available) return <div className="pt-page pt-insurance"><header className="pt-page-head l-flex l-mid l-g16"><h1 className="pt-hello">{t.insurance}</h1></header><Card mark="staff" title={t.insOff} none>{null}</Card></div>;
  const send = async () => {
    if (!front) return;
    if ([front, back].some((f) => f && !['image/jpeg', 'image/png'].includes(f.type))) { void message.error(t.insTypes); return; }
    setBusy(true);
    const form = new FormData();
    if (note.trim()) form.append('note', note.trim());
    form.append('front', front, front.name); if (back) form.append('back', back, back.name);
    try { await papi('/api/portal/coverage/card', { form }); void message.success(t.insSent); setFront(null); setBack(null); setNote(''); await q.refetch(); }
    catch (e) { void message.error(say(e, t)); }
    finally { setBusy(false); }
  };
  return (
    <div className="pt-page pt-insurance">
      <header className="pt-page-head l-flex l-mid l-g16"><h1 className="pt-hello">{t.insurance}</h1></header>
      {q.data.coverage.length === 0 && <Card mark="staff" title={t.insNone} none>{null}</Card>}
      {/* Coverage looks like the card in the member's wallet: the plan, then the number somebody will ask for, large (Oscar, One Medical). */}
      {q.data.coverage.map((c) => (
        <section key={c.id} className="pt-card is-small pt-cover">
          <h2 className="pt-card-title">{c.payer ?? t.insurance}</h2>
          {c.member_number && <p className="pt-cover-number"><span>{t.insMember}</span><strong>{c.member_number}</strong></p>}
          <ul className="pt-bill-list">
            {c.plan && <li><span>{t.insPlan}</span><strong>{c.plan}</strong></li>}
            {c.starts && <li><span>{t.insDates}</span><strong>{longDate(c.starts, lang)} – {c.ends ? longDate(c.ends, lang) : t.insNoEnd}</strong></li>}
          </ul>
          <p className="pt-cover-state">{c.checked_on ? `${c.active === true ? `${t.insActive} · ` : c.active === false ? `${t.insNotActive} · ` : ''}${t.insChecked(longDate(c.checked_on, lang))}` : t.insNotChecked}</p>
        </section>
      ))}
      <Card title={t.insSend} mark="camera" small>
        {q.data.waiting.map((w) => <p key={w.id} className="pt-quiet">{t.insWaiting(longDate(w.sent_at, lang))}</p>)}
        <PhotoPick label={t.insFront} file={front} onPick={setFront} />
        <PhotoPick label={t.insBack} file={back} onPick={setBack} />
        <Input.TextArea value={note} onChange={(e) => setNote(e.target.value)} autoSize={{ minRows: 2, maxRows: 5 }} maxLength={500} aria-label={t.insNote} placeholder={t.insNote} />
        <Button type="primary" size="large" loading={busy} disabled={!front} onClick={() => void send()}>{t.send}</Button>
      </Card>
    </div>
  );
}
