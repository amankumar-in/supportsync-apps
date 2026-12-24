// A member's own link for a class session: their class, when and where, and whether they will come.
// It shows only this person's own class. Nobody else on the roster is named.
import { CalendarOutlined, EnvironmentOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Result, Skeleton, Space, Typography } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import '../../../styles/calendar-public.css';

interface Invite { agency: string; language: 'en' | 'es'; first_name: string | null; title: string; topic: string | null; when: string; where: string | null; answer: 'accepted' | 'declined' | null; over: boolean; cancelled: boolean; /** Shown without the word class, its topic or its place. */ neutral: boolean }
const WORDS = {
  en: { hello: (n: string | null) => (n ? `Hello ${n},` : 'Hello,'), lead: 'You are invited to this class.', topic: 'Topic', yes: 'I will come', no: 'I cannot come', saidYes: 'Thank you. We will see you there.', saidNo: 'Thank you for telling us. Your care team may call to offer another date.', change: 'Change my answer', over: 'This session has already started.', cancelled: 'This session was canceled. Your care team will be in touch.', gone: 'This link is not available', goneSub: 'Please call the agency.', wrong: 'Something went wrong. Please try again.' },
  es: { hello: (n: string | null) => (n ? `Hola ${n}:` : 'Hola:'), lead: 'Le invitamos a esta clase.', topic: 'Tema', yes: 'Sí asistiré', no: 'No puedo asistir', saidYes: 'Gracias. Le esperamos.', saidNo: 'Gracias por avisarnos. Su equipo de atención puede llamarle para ofrecerle otra fecha.', change: 'Cambiar mi respuesta', over: 'Esta sesión ya comenzó.', cancelled: 'Esta sesión fue cancelada. Su equipo de atención se comunicará con usted.', gone: 'Este enlace no está disponible', goneSub: 'Por favor llame a la agencia.', wrong: 'Algo salió mal. Inténtelo de nuevo.' },
};

export function ClassInvitePublicPage() {
  const { token } = useParams();
  const q = useQuery({ queryKey: ['public-class', token], queryFn: () => api<Invite>(`/api/public/class/${token}`), retry: false });
  const [data, setData] = useState<Invite | null>(null);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const o = data ?? q.data;
  if (q.isPending) return <main className="calp-shell"><Card className="calp-card calp-narrow"><Skeleton active /></Card></main>;
  if (q.error || !o) return <main className="calp-shell"><Result status="warning" title={WORDS.en.gone} subTitle={WORDS.en.goneSub} /></main>;
  const w = WORDS[o.language] ?? WORDS.en;
  const answer = async (a: 'accepted' | 'declined') => { setBusy(a); setProblem(null); try { setData(await api<Invite>(`/api/public/class/${token}`, { json: { answer: a } })); setChanging(false); } catch (e) { setProblem(e instanceof ApiError ? e.message : w.wrong); } finally { setBusy(null); } };
  const open = !o.over && !o.cancelled;
  return (
    <main className="calp-shell" lang={o.language}>
      <Card className="calp-card calp-narrow">
        <Typography.Text type="secondary">{o.agency}</Typography.Text>
        <Typography.Paragraph className="ss-gap-top">{w.hello(o.first_name)}{o.neutral ? '' : ` ${w.lead}`}</Typography.Paragraph>
        <Typography.Title level={3} aria-level={1} className="calp-title">{o.title}</Typography.Title>
        {o.topic && <Typography.Paragraph>{w.topic}: {o.topic}</Typography.Paragraph>}
        <Typography.Paragraph className="calp-when"><CalendarOutlined /> {o.when}</Typography.Paragraph>
        {o.where && <Typography.Paragraph className="calp-when"><EnvironmentOutlined /> {o.where}</Typography.Paragraph>}
        {o.cancelled ? <Alert type="warning" showIcon title={w.cancelled} /> : o.over ? <Alert type="info" showIcon title={w.over} /> : null}
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-top" />}
        {open && o.answer && !changing && (
          <>
            <Alert type={o.answer === 'accepted' ? 'success' : 'info'} showIcon title={o.answer === 'accepted' ? w.saidYes : w.saidNo} className="ss-gap-top" />
            <Button type="link" onClick={() => setChanging(true)}>{w.change}</Button>
          </>
        )}
        {open && (!o.answer || changing) && (
          <Space orientation="vertical" className="ss-full ss-gap-top">
            <Button type="primary" size="large" block loading={busy === 'accepted'} onClick={() => void answer('accepted')}>{w.yes}</Button>
            <Button size="large" block loading={busy === 'declined'} onClick={() => void answer('declined')}>{w.no}</Button>
          </Space>
        )}
      </Card>
    </main>
  );
}
