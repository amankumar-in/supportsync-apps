// Getting in: setting the account up from an invitation link, and signing in afterwards.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Form, Input, Result, Select, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { papi, PortalError, type Choice } from './api';
import { BirthDate } from '../platform/BirthDate';
import { formatPhone } from '../lib/format';
import { say } from './say';
import { usePortal } from './context';
import { LANGUAGE_NAMES, type Lang } from './strings';

export function Frame({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) {
  const { lang, setLang, t } = usePortal();
  return (
    <div className="pt-gate">
      <div className="pt-gate-card">
        <div className="pt-gate-lang"><Select size="small" value={lang} onChange={(value: Lang) => setLang(value)} options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Español' }]} aria-label={t.language} /></div>
        <Typography.Title level={2}>{title}</Typography.Title>
        {intro && <Typography.Paragraph className="pt-lead">{intro}</Typography.Paragraph>}
        {children}
      </div>
    </div>
  );
}

export function StartPage() {
  const { token = '' } = useParams();
  const { t, lang } = usePortal();
  const state = useQuery({ queryKey: ['portal-invite', token], queryFn: () => papi<{ ok: boolean; kind: string; needs_date_of_birth: boolean; needs_email: boolean; min_password: number; languages: Choice[]; phone: string | null }>(`/api/portal/invite/${token}`) });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false); const [asked, setAsked] = useState(false);
  if (state.isLoading) return <Frame title={t.setUp}><Skeleton active /></Frame>;
  if (state.error) return <Frame title={t.setUp}><Result status="info" title={(state.error as PortalError).message || t.linkDead} /></Frame>;
  if (done) return <Frame title={t.setUp}><Result status="success" title={t.setUpDone} extra={<Link to="/my/sign-in"><Button type="primary" size="large">{t.signIn}</Button></Link>} /></Frame>;
  const submit = async (values: { email?: string; dob?: string; password: string; spoken?: string; terms: boolean }) => {
    setBusy(true); setProblem(null);
    try { await papi(`/api/portal/invite/${token}`, { json: { password: values.password, email: values.email ?? null, date_of_birth: values.dob ?? null, lang, spoken_language: values.spoken ?? null, accept_terms: values.terms === true } }); setDone(true); }
    catch (e) { const error = e as PortalError; setProblem(error.status === 0 ? t.offline : error.message || t.problem); }
    finally { setBusy(false); }
  };
  return (
    <Frame title={t.setUp} intro={t.setUpIntro}>
      {problem && <Alert className="pt-alert" type="error" showIcon title={problem} />}
      <Form layout="vertical" size="large" requiredMark={false} initialValues={{ spoken: lang === 'es' ? 'spanish' : 'english' }} onFinish={(values) => void submit(values)}>
        {state.data!.needs_email && <Form.Item name="email" label={t.email} rules={[{ required: true, type: 'email', message: t.email }]}><Input type="email" autoComplete="email" /></Form.Item>}
        {state.data!.needs_date_of_birth && <Form.Item name="dob" label={t.dob} extra={t.dobWhy} rules={[{ required: true, message: t.dobWrong }]}><BirthDate lang={lang} /></Form.Item>}
        <Form.Item name="password" label={t.newPassword} extra={t.passwordRule} rules={[{ required: true, min: state.data!.min_password, message: t.passwordRule }]}><Input.Password autoComplete="new-password" /></Form.Item>
        {state.data!.languages.length > 0 && <Form.Item name="spoken" label={t.callLanguage}><Select showSearch={{ optionFilterProp: 'label' }} options={state.data!.languages.map((l) => ({ value: l.value, label: LANGUAGE_NAMES[l.value] ?? l.label }))} /></Form.Item>}
        <Form.Item name="terms" valuePropName="checked" rules={[{ validator: (_, value) => (value ? Promise.resolve() : Promise.reject(new Error(t.terms))) }]}><Checkbox>{t.terms}</Checkbox></Form.Item>
        <Button type="primary" htmlType="submit" block loading={busy}>{t.create}</Button>
      </Form>
      {asked ? <Alert className="pt-alert ss-gap-top" type="success" showIcon title={t.ratherTalkDone} />
        : <Button block size="large" className="ss-gap-top" onClick={() => void papi(`/api/portal/invite/${token}/call-me`, { json: {} }).then(() => setAsked(true)).catch((e: unknown) => setProblem(say(e, t)))}>{t.ratherTalk}</Button>}
      {state.data!.phone && <Typography.Paragraph className="pt-gate-alt"><a href={`tel:${state.data!.phone}`}>{t.callUs(formatPhone(state.data!.phone))}</a></Typography.Paragraph>}
      <Typography.Paragraph className="pt-gate-alt"><Link to="/my/sign-in">{t.haveSignIn}</Link></Typography.Paragraph>
    </Frame>
  );
}

export function SignInPage() {
  const { t } = usePortal();
  const navigate = useNavigate(); const next = useSearchParams()[0].get('next') ?? ''; const after = next.startsWith('/my/') ? next : '/my';
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (values: { email: string; password: string }) => {
    setBusy(true); setProblem(null);
    try { await papi('/api/auth/sign-in/email', { json: { email: values.email.trim().toLowerCase(), password: values.password } }); navigate(after); }
    catch (e) { const error = e as PortalError; setProblem(error.status === 0 ? t.offline : t.wrongSignIn); }
    finally { setBusy(false); }
  };
  return (
    <Frame title={t.signIn}>
      {problem && <Alert className="pt-alert" type="error" showIcon title={problem} />}
      <Form layout="vertical" size="large" requiredMark={false} onFinish={(values) => void submit(values)}>
        <Form.Item name="email" label={t.email} rules={[{ required: true, message: t.email }]}><Input type="email" autoComplete="username" /></Form.Item>
        <Form.Item name="password" label={t.password} rules={[{ required: true, message: t.password }]}><Input.Password autoComplete="current-password" /></Form.Item>
        <Button type="primary" htmlType="submit" block loading={busy}>{t.signIn}</Button>
      </Form>
      <Typography.Paragraph className="pt-gate-alt"><Link to="/forgot-password">{t.forgot}</Link></Typography.Paragraph>
    </Frame>
  );
}
