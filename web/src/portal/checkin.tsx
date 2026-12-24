// Checking in before a visit, one card for each thing to look over (PORT-142). Precedent: MyChart's eCheck-In.
import { useTyped } from '../lib/typed';
import { CheckCircleFilled } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Skeleton } from 'antd';
import { useState } from 'react';
import { formatPhone } from '../lib/format';
import { Link, useParams } from 'react-router';
import { papi } from './api';
import { longDate, usePortal } from './context';
import { BackLink, Card } from './parts';
import { say } from './say';

interface Step { key: 'details' | 'coverage' | 'medicines' | 'papers'; answer: { ok: boolean; note: string | null } | null; phone?: string | null; email?: string | null; address?: string | null; plans?: Array<{ name: string | null; number: string | null }>; medications?: string[]; allergies?: string[]; open?: number }
interface CheckIn { start: string; time_zone: string; done: boolean; bill: boolean; steps: Step[] }

function One({ id, step, onDone }: { id: string; step: Step; onDone: () => void }) {
  const { t } = usePortal(); const { message } = App.useApp();
  const [changed, setChanged] = useState(false); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); useTyped('check', note, setNote);
  const send = async (ok: boolean) => { setBusy(true); try { await papi(`/api/portal/appointments/${encodeURIComponent(id)}/check-in`, { json: { step: step.key, ok, note: ok ? null : note } }); setChanged(false); onDone(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  const lines = (label: string, values: string[]) => <p><strong>{label}:</strong> {values.length ? values.join(', ') : t.checkNone}</p>;
  return (
    <Card title={t.checkSteps[step.key]}>
      {step.key === 'details' && <>{lines(t.phoneLabel, step.phone ? [formatPhone(step.phone)] : [])}{lines(t.email, [step.email ?? ''].filter(Boolean))}{step.address && lines(t.homeAddress, [step.address])}</>}
      {step.key === 'coverage' && lines(t.insurance, (step.plans ?? []).map((p) => [p.name, p.number].filter(Boolean).join(' · ')))}
      {step.key === 'medicines' && <>{lines(t.meds, step.medications ?? [])}{lines(t.allergies, step.allergies ?? [])}</>}
      {step.key === 'papers' && (step.open ? <><p>{t.checkOpen(step.open)}</p><Link to="/my"><Button size="large" block>{t.readyPapers}</Button></Link></> : <p className="pt-ok"><CheckCircleFilled /> {t.checkNothing}</p>)}
      {step.key !== 'papers' && step.answer && !changed && <><p className="pt-ok"><CheckCircleFilled /> {step.answer.ok ? t.checkRight : t.checkSent}</p><Button type="text" size="large" onClick={() => setChanged(true)}>{t.checkWrong}</Button></>}
      {step.key !== 'papers' && !step.answer && !changed && <div className="pt-actions"><Button size="large" loading={busy} onClick={() => void send(true)}>{t.checkOk}</Button><Button size="large" onClick={() => setChanged(true)}>{t.checkWrong}</Button></div>}
      {changed && <div className="pt-ask">
        <label className="pt-label" htmlFor={`check-${step.key}`}>{t.checkWhat}</label><Input.TextArea id={`check-${step.key}`} rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        <span className="pt-actions"><Button size="large" loading={busy} disabled={!note.trim()} onClick={() => void send(false)}>{t.send}</Button><Button size="large" onClick={() => setChanged(false)}>{t.cancel}</Button></span>
      </div>}
    </Card>
  );
}

export function CheckInPage() {
  const { t, lang } = usePortal(); const { id = '' } = useParams(); const client = useQueryClient();
  const q = useQuery({ queryKey: ['portal-checkin', id], queryFn: () => papi<CheckIn>(`/api/portal/appointments/${encodeURIComponent(id)}/check-in`) });
  const back = <BackLink to="/my/appointments" label={t.appointments} />;
  if (q.isLoading) return <Card><Skeleton active paragraph={{ rows: 5 }} title={false} /></Card>;
  if (!q.data) return <>{back}<Card><p className="pt-quiet">{say(q.error, t)}</p></Card></>;
  return (
    <>
      {back}
      <h1 className="pt-hello">{t.checkIn}</h1>
      <p>{longDate(q.data.start, lang, q.data.time_zone)}</p>
      {q.data.done && <Card><p className="pt-ok" role="status"><CheckCircleFilled /> {t.checkDone}</p></Card>}
      {q.data.steps.map((s) => <One key={s.key} id={id} step={s} onDone={() => void client.invalidateQueries({ queryKey: ['portal-checkin', id] })} />)}
      {q.data.bill && <Card><Link to="/my/bills"><Button size="large" block>{t.checkBill}</Button></Link></Card>}
    </>
  );
}
