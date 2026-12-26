// The accessibility statement, for anybody, signed in or not, with the form to report what gets in the way and the page that shows our answer (NFR-022).
// Precedent: the W3C accessibility statement generator: standard, known limits, how it is tested, feedback with the time to an answer.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input } from 'antd';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { setPageTitle } from '../../lib/title';
import { setSignInLang, useSignInWords } from '../../pages/auth-words';
import { Head, Section, Status } from '../../ui/Page';
import { LanguageSwitch, PublicFrame } from '../calendar/public/PublicFrame';
import { REVIEWED, WORDS, type Words } from './words';
import '../../styles/accessibility.css';

interface Report { number: string; doing: string; state: keyof Words['state']; due_on: string; answer: string | null; answered_at: string | null; sent_at: string }
type Lang = 'en' | 'es';
/** A day without the setup of an agency, in the words of the page. */
const day = (value: string, lang: Lang) => new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { dateStyle: 'medium', timeZone: value.length === 10 ? 'UTC' : 'America/Los_Angeles' }).format(new Date(value));
const TONE = { new: 'none', working: 'info', fixed: 'good', closed: 'none' } as const;

export function AccessibilityPage() {
  const { key } = useParams(); const { lang } = useSignInWords(); const w = WORDS[lang];
  useEffect(() => { document.documentElement.lang = lang; return () => { document.documentElement.lang = 'en'; }; }, [lang]);
  useEffect(() => { setPageTitle(w.title); }, [w.title]);
  return <PublicFrame own lang={lang} agency={{ name: 'SupportSync' }} tools={<LanguageSwitch lang={lang} setLang={setSignInLang} />}>{key ? <Answer id={key} w={w} lang={lang} /> : <Statement w={w} lang={lang} />}</PublicFrame>;
}

function Statement({ w, lang }: { w: Words; lang: Lang }) {
  const [asked] = useSearchParams(); const member = asked.get('for') === 'member';
  const mine = useQuery({ queryKey: ['accessibility-mine'], queryFn: () => api<{ reports: Report[] }>('/api/accessibility'), enabled: !member, retry: false, staleTime: 30_000 });
  return (
    <div className="acc">
      <Head title={w.title} about={w.reviewed(day(REVIEWED, lang))} />
      <p>{w.aim}</p>
      <Section title={w.limitsTitle}><ul>{w.limits.map((l) => <li key={l}>{l}</li>)}</ul><p>{w.tested}</p></Section>
      <Section title={w.reportTitle}>{(member || mine.isError) && <p>{w.soon}</p>}<ReportForm w={w} lang={lang} from={asked.get('from')} who={mine.data ? 'staff' : member ? 'member' : 'public'} /></Section>
      {Boolean(mine.data?.reports.length) && <Section title={w.yours} count={mine.data!.reports.length}>{mine.data!.reports.map((r) => <One key={r.number} r={r} w={w} lang={lang} />)}</Section>}
    </div>
  );
}

function ReportForm({ w, lang, from, who }: { w: Words; lang: Lang; from: string | null; who: 'staff' | 'member' | 'public' }) {
  const [form] = Form.useForm(); const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [sent, setSent] = useState<{ number: string; key: string; due_on: string } | null>(null);
  const send = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { setSent(await api(who === 'staff' ? '/api/accessibility' : '/api/public/accessibility', { json: { ...v, lang, ...(who === 'staff' ? {} : { from: who }) } })); form.resetFields(); void client.invalidateQueries({ queryKey: ['accessibility-mine'] }); }
    catch (e) { setProblem(e instanceof ApiError && e.message ? e.message : w.failed); } finally { setBusy(false); }
  };
  if (sent) {
    const link = `${window.location.origin}/accessibility/${sent.key}`;
    return <Alert type="success" showIcon role="status" title={w.sent(sent.number)} description={<><p>{w.answerBy(day(sent.due_on, lang))}</p>{who !== 'staff' && <><p>{w.keep}</p><p className="l-any"><a href={link}>{link}</a></p></>}<div className="l-flex l-wrap l-g8">{who !== 'staff' && <Button onClick={() => void navigator.clipboard.writeText(link).then(() => message.success(w.copied))}>{w.copy}</Button>}<Button onClick={() => setSent(null)}>{w.another}</Button></div></>} />;
  }
  return (
    <Form form={form} layout="vertical" initialValues={{ page: from ?? undefined, uses: [], stops: false }} onFinish={(v) => void send(v as Record<string, unknown>)} className="acc-form">
      {problem && <Alert type="error" showIcon role="alert" title={problem} className="ss-gap-bottom" />}
      <Form.Item name="doing" label={w.doing} rules={[{ required: true, whitespace: true, message: w.required.doing }]}><Input maxLength={500} placeholder={w.doingLike} /></Form.Item>
      <Form.Item name="problem" label={w.problem} extra={w.noNames} rules={[{ required: true, whitespace: true, message: w.required.problem }]}><Input.TextArea autoSize={{ minRows: 4, maxRows: 14 }} maxLength={3000} /></Form.Item>
      <Form.Item name="uses" label={w.uses}><Checkbox.Group options={Object.entries(w.use).map(([value, label]) => ({ value, label }))} /></Form.Item>
      <Form.Item name="stops" valuePropName="checked"><Checkbox>{w.stops}</Checkbox></Form.Item>
      <Form.Item name="page" hidden><Input /></Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>{w.send}</Button>
    </Form>
  );
}

const One = ({ r, w, lang }: { r: Report; w: Words; lang: Lang }) => (
  <article className="acc-report"><h3>{w.report(r.number)} <Status tone={TONE[r.state]}>{w.state[r.state]}</Status></h3><p>{r.doing}</p>
    {r.answer ? <><h4>{w.answer}</h4><p className="l-preline">{r.answer}</p></> : <p>{w.answerBy(day(r.due_on, lang))}</p>}<small>{w.sentOn(day(r.sent_at, lang))}</small></article>
);
function Answer({ id, w, lang }: { id: string; w: Words; lang: Lang }) {
  const query = useQuery({ queryKey: ['accessibility', id], queryFn: () => api<Report>(`/api/public/accessibility/${encodeURIComponent(id)}`), retry: false });
  return <div className="acc"><Head title={w.title} back={{ to: '/accessibility', label: w.back }} />{query.data ? <One r={query.data} w={w} lang={lang} /> : query.isError && <Alert type="warning" showIcon role="alert" title={w.notFound} />}</div>;
}
