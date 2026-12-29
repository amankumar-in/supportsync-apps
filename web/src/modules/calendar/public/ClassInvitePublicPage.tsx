// A member's own link for a class session: their class, when and where, and whether they will come.
// It shows only this person's own class. Nobody else on the roster is named.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import { Nothing } from '../../../ui/Page';
import { PublicFrame } from './PublicFrame';
import '../../../styles/calendar-public.css';

interface Invite { agency: string; language: 'en' | 'es'; first_name: string | null; title: string; topic: string | null; when: string; where: string | null; answer: 'accepted' | 'declined' | null; over: boolean; cancelled: boolean; /** Shown without the word class, its topic or its place. */ neutral: boolean }
const WORDS = {
  en: { hello: (n: string | null) => (n ? `Hello ${n},` : 'Hello,'), lead: 'You are invited to this class.', topic: 'Topic', yes: 'I will come', no: 'I cannot come', saidYes: 'Thank you. We will see you there.', saidNo: 'Thank you for telling us. Your care team may call to offer another date.', change: 'Change my answer', over: 'This session has already started.', cancelled: 'This session was canceled. Your care team will be in touch.', gone: 'This link is not available', goneSub: 'Please call the agency.', wrong: 'Something went wrong. Please try again.' },
  es: { hello: (n: string | null) => (n ? `Hola ${n}:` : 'Hola:'), lead: 'Le invitamos a esta clase.', topic: 'Tema', yes: 'Sí, asistiré', no: 'No puedo asistir', saidYes: 'Gracias. Le esperamos.', saidNo: 'Gracias por avisarnos. Su equipo de atención puede llamarle para ofrecerle otra fecha.', change: 'Cambiar mi respuesta', over: 'Esta sesión ya comenzó.', cancelled: 'Esta sesión fue cancelada. Su equipo de atención se comunicará con usted.', gone: 'Este enlace no está disponible', goneSub: 'Por favor llame a la agencia.', wrong: 'Algo salió mal. Inténtelo de nuevo.' },
};

export function ClassInvitePublicPage() {
  const { token } = useParams();
  const q = useQuery({ queryKey: ['public-class', token], queryFn: () => api<Invite>(`/api/public/class/${token}`), retry: false });
  const [data, setData] = useState<Invite | null>(null);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const o = data ?? q.data;
  if (q.isPending) return <div className="calb"><Skeleton active /></div>;
  if (q.error || !o) return <PublicFrame agency={{ name: 'SupportSync' }} own sheet="narrow"><Nothing sign="link" title={WORDS.en.gone}>{WORDS.en.goneSub}</Nothing></PublicFrame>;
  const w = WORDS[o.language] ?? WORDS.en;
  const answer = async (a: 'accepted' | 'declined') => { setBusy(a); setProblem(null); try { setData(await api<Invite>(`/api/public/class/${token}`, { json: { answer: a } })); setChanging(false); } catch (e) { setProblem(e instanceof ApiError ? e.message : w.wrong); } finally { setBusy(null); } };
  const open = !o.over && !o.cancelled;
  return (
    <PublicFrame agency={{ name: o.agency }} lang={o.language} sheet="narrow">
      <div className="calb-intro">
        <h1>{o.title}</h1>
        <p>{w.hello(o.first_name)}{o.neutral ? '' : <><br />{w.lead}</>}</p>
      </div>
      <ul className="calp-facts l-list">
        <li><Icon name="calendar" size={20} /><span><strong>{o.when}</strong></span></li>
        {o.where && <li><Icon name="place" size={20} /><span><strong>{o.where}</strong></span></li>}
        {o.topic && <li><Icon name="info" size={20} /><span><strong>{o.topic}</strong><small>{w.topic}</small></span></li>}
      </ul>
      {o.cancelled ? <Alert type="warning" showIcon title={w.cancelled} className="ss-gap-top" /> : o.over ? <Alert type="info" showIcon title={w.over} className="ss-gap-top" /> : null}
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-top" />}
      {open && o.answer && !changing && (
        <>
          <Alert type={o.answer === 'accepted' ? 'success' : 'info'} showIcon title={o.answer === 'accepted' ? w.saidYes : w.saidNo} className="ss-gap-top" />
          <Button type="link" onClick={() => setChanging(true)}>{w.change}</Button>
        </>
      )}
      {open && (!o.answer || changing) && (
        <div className="calp-actions">
          <Button type="primary" size="large" block loading={busy === 'accepted'} onClick={() => void answer('accepted')}>{w.yes}</Button>
          <Button size="large" block loading={busy === 'declined'} onClick={() => void answer('declined')}>{w.no}</Button>
        </div>
      )}
    </PublicFrame>
  );
}
