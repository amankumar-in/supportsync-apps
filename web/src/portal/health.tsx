// The member's Health page: medications with a refill request, shared test results, allergies and vaccines.
// Precedent: MyChart's Medications and Test Results.
import { ExperimentOutlined, FileTextOutlined, MedicineBoxOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Skeleton, Tag } from 'antd';
import { useState } from 'react';
import { papi, portalDownload, type Health, type HealthMed } from './api';
import { longDate, usePortal } from './context';
import { Card } from './parts';
import { say } from './say';
import { SharingCards } from './sharing';

/** Signed notes the care team wrote after a visit. A held one is named only to the member, who can ask for it to be reviewed. */
function Notes() {
  const { t, lang } = usePortal(); const { message } = App.useApp();
  const q = useQuery({ queryKey: ['portal-notes'], queryFn: () => papi<{ notes: Array<{ id: string; date: string; kind: string | null; by: string | null }>; held: Array<{ id: string; date: string }> }>('/api/portal/notes') });
  const [asked, setAsked] = useState<string[]>([]);
  if (!q.data || (!q.data.notes.length && !q.data.held.length)) return null;
  const fail = (e: unknown) => void message.error(say(e, t));
  return (
    <Card title={t.notes} icon={<FileTextOutlined />}>
      <ul className="pt-list">
        {q.data.notes.map((n) => <li key={n.id}>
          <span className="pt-list-main"><strong>{longDate(n.date, lang)}</strong><span className="pt-meta">{[n.kind, n.by ? t.with(n.by) : null].filter(Boolean).join(' · ')}</span></span>
          <Button size="large" onClick={() => void portalDownload(`/api/portal/notes/${n.id}/file`).catch(fail)}>{t.noteRead}</Button>
        </li>)}
        {q.data.held.map((n) => <li key={n.id}>
          <span className="pt-list-main"><strong>{longDate(n.date, lang)}</strong><span className="pt-meta">{t.noteHeld}</span></span>
          {asked.includes(n.id) ? <span className="pt-meta">{t.noteAsked}</span> : <Button size="large" onClick={() => void papi(`/api/portal/notes/${n.id}/review`, { json: {} }).then(() => setAsked((a) => [...a, n.id])).catch(fail)}>{t.noteAsk}</Button>}
        </li>)}
      </ul>
    </Card>
  );
}

function Medication({ med, refills, onDone }: { med: HealthMed; refills: boolean; onDone: () => void }) {
  const { t, lang } = usePortal(); const { message } = App.useApp();
  const [open, setOpen] = useState(false); const [left, setLeft] = useState(''); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const send = async () => { setBusy(true); try { await papi(`/api/portal/health/medications/${med.id}/refill`, { json: { left, note } }); void message.success(t.refillSent); setOpen(false); onDone(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  const how = [med.dose, med.route ? t.routes[med.route] ?? med.how_taken : null, med.how_often, med.as_needed ? t.asNeeded : null].filter(Boolean).join(', ');
  return (
    <li>
      <span className="pt-list-main">
        <strong>{med.name}</strong>{how && <span>{how}</span>}
        <span className="pt-meta">{[med.why ? t.takenFor(med.why) : null, med.prescriber ? t.prescribedBy(med.prescriber) : null, med.pharmacy].filter(Boolean).join(' · ')}</span>
        {med.refill_asked_at ? <span className="pt-meta">{t.refillAsked(longDate(med.refill_asked_at, lang))}</span> : refills && !med.on_hold && !open && <span><Button onClick={() => setOpen(true)}>{t.askRefill}</Button></span>}
        {open && <span className="pt-ask">
          <label className="pt-label" htmlFor={`left-${med.id}`}>{t.refillLeft}</label><Input id={`left-${med.id}`} maxLength={100} value={left} onChange={(e) => setLeft(e.target.value)} />
          <label className="pt-label" htmlFor={`note-${med.id}`}>{t.noteOptional}</label><Input.TextArea id={`note-${med.id}`} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          <span className="pt-actions"><Button type="primary" size="large" loading={busy} onClick={() => void send()}>{t.refillSend}</Button><Button size="large" onClick={() => setOpen(false)}>{t.cancel}</Button></span>
        </span>}
      </span>
      {med.on_hold && <Tag variant="filled">{t.onHold}</Tag>}
    </li>
  );
}

export function HealthPage({ refills }: { refills: boolean }) {
  const { t, lang } = usePortal();
  const q = useQuery({ queryKey: ['portal-health'], queryFn: () => papi<Health>('/api/portal/health') }); const h = q.data;
  if (q.isLoading) return <Card><Skeleton active paragraph={{ rows: 5 }} title={false} /></Card>;
  if (q.error || !h) return <Card><p className="pt-quiet">{say(q.error, t)}</p><Button onClick={() => void q.refetch()}>{t.tryAgain}</Button></Card>;
  if (!h.available) return <><h1 className="pt-hello">{t.health}</h1><Card><p className="pt-quiet">{t.healthOff}</p></Card></>;
  const none = (text: string) => <p className="pt-quiet">{text}</p>;
  return (
    <>
      <h1 className="pt-hello">{t.health}</h1>
      <Card title={t.meds} icon={<MedicineBoxOutlined />}>
        {h.medications!.length ? <><ul className="pt-list">{h.medications!.map((m) => <Medication refills={refills} key={m.id} med={m} onDone={() => void q.refetch()} />)}</ul><p className="pt-quiet">{t.medWrong}</p></> : none(t.medsNone)}
      </Card>
      <Notes />
      <Card title={t.results} icon={<ExperimentOutlined />}>
        {h.results!.length ? <ul className="pt-list">{h.results!.map((r) => (
          <li key={r.id}>
            <span className="pt-list-main">
              <strong>{r.test}</strong><span>{[r.value, r.unit].filter(Boolean).join(' ')}</span>
              <span className="pt-meta">{[r.day ? longDate(r.day, lang) : null, r.range ? t.normalRange(r.range) : null].filter(Boolean).join(' · ')}</span>
              {r.comment && <span><strong>{t.fromTeam}:</strong> {r.comment}</span>}
            </span>
            <span>{r.is_new && <Tag color="blue">{t.docNew}</Tag>}{r.corrected && <Tag>{t.corrected}</Tag>}{t.flags[r.flag] && <Tag color={r.flag === 'normal' ? undefined : r.flag === 'critical' ? 'red' : 'gold'}>{t.flags[r.flag]}</Tag>}</span>
          </li>))}</ul> : none(t.resultsNone)}
      </Card>
      {h.conditions && <Card title={t.conditions}>
        {h.conditions.length ? <ul className="pt-list">{h.conditions.map((c) => <li key={c.id}><span className="pt-list-main"><strong>{c.name}</strong></span></li>)}</ul> : none(t.conditionsNone)}
      </Card>}
      <Card title={t.allergies}>
        {h.allergies!.length ? <ul className="pt-list">{h.allergies!.map((a) => <li key={a.id}><span className="pt-list-main"><strong>{a.name}</strong>{a.reaction && <span className="pt-meta">{a.reaction}</span>}</span></li>)}</ul> : none(h.no_known_allergies ? t.noKnownAllergies : t.allergiesNone)}
      </Card>
      <Card title={t.vaccines}>
        {h.vaccines!.length ? <ul className="pt-list">{h.vaccines!.map((v) => <li key={v.id}><span className="pt-list-main"><strong>{v.vaccine}</strong><span className="pt-meta">{[v.given_on ? longDate(v.given_on, lang) : null, v.next_due ? t.nextDue(longDate(v.next_due, lang)) : null].filter(Boolean).join(' · ')}</span></span></li>)}</ul> : none(t.vaccinesNone)}
      </Card>
      <SharingCards />
    </>
  );
}
