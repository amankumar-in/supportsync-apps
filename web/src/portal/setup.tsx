import { WelcomeScene } from './Scene';
import { enter as openSite } from '../lib/sign-in';
// Getting in: setting the account up from an invitation link, and signing in afterwards.
import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Form, Input, Result, Select, Skeleton, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useBrand } from '../lib/brand';
import { agencyHint, papi, PortalError, type Choice, type Face } from './api';
import { notePasskey, passkeyNote, passkeysHere } from './passkeys-here';
import { addPasskey } from './security';
import { BirthDate } from '../platform/BirthDate';
import { formatPhone } from '../lib/format';
import { OwnFace } from '../shell/Brand';
import { AuthLanguage, AuthShell } from '../pages/AuthShell';
import { say } from './say';
import { Icon } from '../ui/Icon';
import { hasTyped } from '../lib/typed';
import { usePortal } from './context';
import { LANGUAGE_NAMES, type Lang } from './strings';

/** Every page before sign-in says whose website it is, like the pages after it. The layout is the one of all sign-in pages (AuthShell). */
export function Frame({ title, intro, children, agency, onLanguage }: { title: string; intro?: string; children: React.ReactNode; agency?: Face | null; onLanguage?: () => void }) {
  const { lang, setLang, t } = usePortal(); const hint = agencyHint.get();
  const asked = useQuery({ queryKey: ['portal-face', hint], queryFn: () => papi<{ agency: Face | null }>(`/api/portal/face${hint ? `?agency=${encodeURIComponent(hint)}` : ''}`), enabled: !agency, staleTime: Infinity }); const face = agency ?? asked.data?.agency; useBrand(face ? face.color : asked.data ? null : undefined);
  useEffect(() => { document.title = `${title} · ${t.appName}`; }, [title, t.appName]); useEffect(() => { agencyHint.set(face?.slug); }, [face?.slug]);
  return (
    <AuthShell
      brand={<div className="ss-auth-face l-flex l-mid l-g8">{!face?.logo && !asked.isLoading && <span className="pt-mark" aria-hidden><Icon name="home" size={20} /></span>}<OwnFace logo={face?.logo} name={face?.name ?? (asked.isLoading ? '' : t.appName)} named={face?.logo_named} /></div>}
      tools={<><AuthLanguage lang={lang} label={t.language} onChange={(value: Lang) => { onLanguage?.(); setLang(value); }} /></>}
      picture={null}
      art={<div className="pt-welcome"><WelcomeScene /></div>}
      footer={<>
        {face?.phone ? <a href={`tel:${face.phone}`}>{t.callUs(formatPhone(face.phone))}</a> : <span />}
        <nav aria-label="SupportSync" className="ss-auth-links"><Link to="/accessibility">{t.accessibility}</Link></nav>
      </>}
    >
      <h1 className="ss-auth-title">{title}</h1>
      {intro && <p className="ss-auth-lede">{intro}</p>}
      {children}
    </AuthShell>
  );
}

/** Asking for a link to choose a new password. The answer is the same whether or not the address is known. */
export function ForgotPage() {
  const { t } = usePortal(); const [busy, setBusy] = useState(false); const [sent, setSent] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const submit = async (v: { email: string }) => { setBusy(true); setProblem(null); try { await papi('/api/auth/request-password-reset', { json: { email: v.email.trim().toLowerCase(), redirectTo: `${window.location.origin}/my/new-password${agencyHint.get() ? `?agency=${encodeURIComponent(agencyHint.get()!)}` : ''}` } }); setSent(true); } catch (e) { setProblem((e as PortalError).status === 0 ? t.offline : (e as PortalError).status === 429 ? t.waitMinute : t.problem); } finally { setBusy(false); } };
  return (
    <Frame title={t.forgot}>
      {problem && <Alert className="pt-alert" type="error" showIcon title={problem} />}
      {sent ? <Alert type="success" showIcon title={t.resetSent} /> : <Form layout="vertical" size="large" requiredMark={false} onFinish={(v) => void submit(v as { email: string })}><Form.Item name="email" label={t.email} rules={[{ required: true, message: t.emailNeeded }, { type: 'email', message: t.emailBad }]}><Input type="email" autoComplete="username" /></Form.Item><Button type="primary" htmlType="submit" block loading={busy}>{t.resetSend}</Button></Form>}
      <Typography.Paragraph className="pt-gate-alt"><Link to="/my/sign-in">{t.backToSignIn}</Link></Typography.Paragraph>
    </Frame>
  );
}
export function NewPasswordPage() {
  const { t } = usePortal(); const [params] = useSearchParams(); const token = params.get('token'); const [busy, setBusy] = useState(false); const [done, setDone] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [dead, setDead] = useState(!token || params.has('error'));
  const submit = async (v: { password: string; code?: string }) => { setBusy(true); setProblem(null); try { await papi('/api/auth/reset-password', { json: { newPassword: v.password, token, code: v.code } }); setDone(true); } catch (e) { const error = e as PortalError; if (/token/i.test(error.message)) setDead(true); else setProblem(error.status === 0 ? t.offline : error.message || t.problem); } finally { setBusy(false); } };
  // The link alone changes nothing: a code texted to the number on file, or one a staff member gives (PORT-035).
  const proof = useQuery({ queryKey: ['portal-recovery', token], enabled: Boolean(token), queryFn: () => papi<{ code_needed: boolean; can_text: boolean }>('/api/portal/recovery/start', { json: { token } }) });
  const [texted, setTexted] = useState<boolean | null>(null);
  const text = () => void papi<{ sent: boolean }>('/api/portal/recovery/text-code', { json: { token } }).then((r) => setTexted(r.sent)).catch((e: unknown) => setProblem(say(e, t)));
  return (
    <Frame title={t.resetTitle}>
      {done ? <Result status="success" title={t.resetDone} extra={<Link to="/my/sign-in"><Button type="primary" size="large">{t.signIn}</Button></Link>} /> : dead ? <Result status="info" title={t.resetDead} extra={<Link to="/my/forgot-password"><Button type="primary" size="large">{t.resetSend}</Button></Link>} /> : (
        <Form layout="vertical" size="large" requiredMark={false} onFinish={(v) => void submit(v as { password: string; code?: string })}>
          {problem && <Alert className="pt-alert" type="error" showIcon title={problem} />}
          <Form.Item name="password" label={t.newPassword} extra={t.passwordRule} rules={[{ required: true, message: t.passwordNeeded }, { min: 12, message: t.passwordShort(12) }, { max: 128, message: t.passwordLong }]}><Input.Password autoComplete="new-password" /></Form.Item>
          {proof.data?.code_needed && (
            <>
              <Form.Item name="code" label={t.recoveryCode} extra={proof.data.can_text ? t.recoveryCodeWhy : t.recoveryCodeStaff} rules={[{ required: true, message: t.codeNeeded }]}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={8} /></Form.Item>
              {proof.data.can_text && <Button size="large" block className="pt-gate-alt" onClick={text}>{t.textMeCode}</Button>}
              {texted !== null && <Alert className="pt-alert" type={texted ? 'success' : 'warning'} showIcon title={texted ? t.codeSent : t.codeNotSent} />}
            </>
          )}
          <Button type="primary" htmlType="submit" block loading={busy}>{t.save}</Button>
        </Form>
      )}
    </Frame>
  );
}

/** Where the printed access sheet leads: the code on it opens the same set-up page as a link does (PORT-013). */
export function SheetPage() {
  const { t } = usePortal(); const navigate = useNavigate(); const [code, setCode] = useState('');
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return (
    <Frame title={t.setUp}>
      <label className="pt-label" htmlFor="pt-sheet-code">{t.sheetCode}</label>
      <Input id="pt-sheet-code" className="ss-gap-bottom" size="large" autoComplete="off" autoCapitalize="characters" value={code} onChange={(e) => setCode(e.target.value)} onPressEnter={() => clean.length === 12 && navigate(clean)} />
      <div className="pt-actions"><Button type="primary" size="large" block disabled={clean.length !== 12} onClick={() => navigate(clean)}>{t.sheetGo}</Button></div>
    </Frame>
  );
}

export function StartPage() {
  const { token = '' } = useParams();
  const { t, lang, setLang } = usePortal();
  const state = useQuery({ queryKey: ['portal-invite', token], queryFn: () => papi<{ ok: boolean; agency: Face; kind: string; needs_date_of_birth: boolean; needs_code?: boolean; needs_email: boolean; privacy_notice?: string | null; privacy_notice_es?: string | null; min_password: number; language_help?: string | null; languages: Choice[]; on_file?: { written: string | null; spoken: string | null } | null; phone: string | null }>(`/api/portal/invite/${token}`) });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false); const [asked, setAsked] = useState(false);
  const chose = useRef(false); const opened = useRef(false); const onFile = state.data?.on_file;
  // The page opens in the member's own language, once; what they switch to after that is their choice.
  useEffect(() => {
    const own = onFile?.written ?? onFile?.spoken; if (opened.current || !state.data) return; opened.current = true;
    if (own === 'spanish' || own === 'english') setLang(own === 'spanish' ? 'es' : 'en');
  }, [state.data, onFile, setLang]);
  if (state.isLoading) return <Frame title={t.setUp}><Skeleton active /></Frame>;
  if (state.error) return <Frame title={t.setUp}><Result status="info" title={(state.error as PortalError).message || t.linkDead} /></Frame>;
  if (done) return <Frame title={t.setUp} agency={state.data?.agency}><Result status="success" title={t.setUpDone} extra={<Link to="/my/sign-in"><Button type="primary" size="large">{t.signIn}</Button></Link>} /></Frame>;
  const submit = async (values: { code?: string; email?: string; dob?: string; password: string; spoken?: string; terms: boolean }) => {
    setBusy(true); setProblem(null);
    try { await papi(`/api/portal/invite/${token}`, { json: { password: values.password, email: values.email ?? null, date_of_birth: values.dob ?? null, code: values.code ?? null, lang, language_chosen: chose.current, spoken_language: values.spoken ?? null, accept_terms: values.terms === true } }); setDone(true); }
    catch (e) { const error = e as PortalError; setProblem(error.status === 0 ? t.offline : error.message || t.problem); }
    finally { setBusy(false); }
  };
  return (
    <Frame title={t.setUp} intro={t.setUpIntro} agency={state.data!.agency} onLanguage={() => { chose.current = true; }}>
      {problem && <Alert className="pt-alert" type="error" showIcon title={problem} />}
      <Form layout="vertical" size="large" requiredMark={false} initialValues={{ spoken: onFile?.spoken ?? undefined }} onFinish={(values) => void submit(values)}>
        {state.data!.needs_email && <Form.Item name="email" label={t.email} rules={[{ required: true, message: t.emailNeeded }, { type: 'email', message: t.emailBad }]}><Input type="email" autoComplete="email" /></Form.Item>}
        {state.data!.needs_code && <Form.Item name="code" label={t.setupCode} extra={t.setupCodeWhy} rules={[{ required: true, message: t.codeSix }, { pattern: /^\s*\d{6}\s*$/, message: t.codeSix }]}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={8} /></Form.Item>}
        {state.data!.needs_date_of_birth && <Form.Item name="dob" label={t.dob} extra={t.dobWhy} rules={[{ required: true, message: t.dobWrong }]}><BirthDate lang={lang} /></Form.Item>}
        <Form.Item name="password" label={t.newPassword} extra={t.passwordRule} rules={[{ required: true, message: t.passwordNeeded }, { min: state.data!.min_password, message: t.passwordShort(state.data!.min_password) }]}><Input.Password autoComplete="new-password" /></Form.Item>
        {state.data!.languages.length > 0 && <Form.Item name="spoken" label={t.callLanguage}><Select showSearch={{ optionFilterProp: 'label' }} options={state.data!.languages.map((l) => ({ value: l.value, label: LANGUAGE_NAMES[l.value] ?? l.label }))} /></Form.Item>}
        {((lang === 'es' && state.data!.privacy_notice_es) || state.data!.privacy_notice) && <details className="pt-notice-more"><summary>{t.readNotice}</summary><p className="pt-notice">{(lang === 'es' && state.data!.privacy_notice_es) || state.data!.privacy_notice}</p></details>}
        <Form.Item name="terms" valuePropName="checked" rules={[{ validator: (_, value) => (value ? Promise.resolve() : Promise.reject(new Error(t.termsNeeded))) }]}><Checkbox>{t.terms}</Checkbox></Form.Item>
        <Button type="primary" htmlType="submit" block loading={busy}>{t.create}</Button>
      </Form>
      {asked ? <Alert className="pt-alert ss-gap-top" type="success" showIcon title={t.ratherTalkDone} />
        : <Button block size="large" className="ss-gap-top" onClick={() => void papi(`/api/portal/invite/${token}/call-me`, { json: {} }).then(() => setAsked(true)).catch((e: unknown) => setProblem(say(e, t)))}>{t.ratherTalk}</Button>}
      {state.data!.language_help && <p className="pt-quiet pt-lines">{state.data!.language_help}</p>}
      <Typography.Paragraph className="pt-gate-alt"><Link to="/my/sign-in">{t.haveSignIn}</Link></Typography.Paragraph>
    </Frame>
  );
}

/** For someone who cannot get in: the way through the agency, in plain words (PORT-035, 039). */
export function CantSignInPage() {
  const { t } = usePortal(); const hint = agencyHint.get(); const phone = useQuery({ queryKey: ['portal-face', hint], queryFn: () => papi<{ agency: Face | null }>(`/api/portal/face${hint ? `?agency=${encodeURIComponent(hint)}` : ''}`), staleTime: Infinity }).data?.agency?.phone;
  return (
    <Frame title={t.cantSignIn}>
      <Typography.Paragraph>{t.cantSignInPhone}</Typography.Paragraph>
      {/* The number stands where the page says to call, as a button a phone can press: it stood only in the small print at the foot. */}
      {phone && <p><a href={`tel:${phone}`}><Button type="primary" size="large" block>{t.callUs(formatPhone(phone))}</Button></a></p>}
      <Typography.Paragraph>{t.cantSignInProof}</Typography.Paragraph>
      <Typography.Paragraph className="pt-gate-alt"><Link to="/my/sign-in">{t.signIn}</Link></Typography.Paragraph>
    </Frame>
  );
}

export function SignInPage() {
  const { t } = usePortal();
  const navigate = useNavigate(); const [asked] = useSearchParams(); const next = asked.get('next') ?? ''; const idled = asked.get('reason') === 'session_idle'; const client = useQueryClient();
  // Where this account belongs, asked of the server now that the password was right (lib/sign-in.ts): staff who came here go to the staff app.
  const goIn = async () => { navigate(await openSite(client, next || '/my')); };
  // After a password, a device that has no passkey of ours is offered one, once (PORT-023).
  const [offering, setOffering] = useState(false);
  const typed = useRef('');
  const enterSite = async () => {
    if (passkeysHere() && !passkeyNote()) {
      const mine = await papi<unknown[]>('/api/auth/passkey/list-user-passkeys').catch(() => null);
      if (mine && !mine.length) { setOffering(true); return; }
    }
    await goIn();
  };
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Set when the password was right and a code is on its way: the days this device may be remembered, 0 for never.
  const [coding, setCoding] = useState<number | null>(null);
  const [remember, setRemember] = useState(false); const [sentAgain, setSentAgain] = useState(false);
  const enter = async (values: { code: string }) => {
    setBusy(true); setProblem(null);
    try { await papi('/api/auth/two-factor/verify-otp', { json: { code: values.code.replace(/\D/g, '') }, headers: remember ? { 'x-remember-device': '1' } : undefined }); await enterSite(); }
    catch (e) { setProblem((e as PortalError).status === 0 ? t.offline : t.codeWrong); }
    finally { setBusy(false); }
  };
  const again = () => void papi('/api/auth/two-factor/send-otp', { json: {} }).then(() => { setSentAgain(true); setProblem(null); }).catch((e: unknown) => setProblem(say(e, t)));
  const submit = async (values: { email: string; password: string }) => {
    setBusy(true); setProblem(null); typed.current = values.password;
    try {
      const answer = await papi<{ twoFactorRedirect?: boolean }>('/api/auth/sign-in/email', { json: { email: values.email.trim().toLowerCase(), password: values.password, rememberMe: false } });
      if (answer?.twoFactorRedirect) { await papi('/api/auth/two-factor/send-otp', { json: {} }); setCoding(Number(/(?:^|; )ss_remember_days=(\d+)/.exec(document.cookie)?.[1] ?? 0)); return; }
      await enterSite();
    }
    catch (e) { const error = e as PortalError; setProblem(error.status === 0 ? t.offline : t.wrongSignIn); }
    finally { setBusy(false); }
  };
  const withPasskey = async () => {
    setBusy(true); setProblem(null);
    try {
      const optionsJSON = await papi<PublicKeyCredentialRequestOptionsJSON>('/api/auth/passkey/generate-authenticate-options');
      await papi('/api/auth/passkey/verify-authentication', { json: { response: await startAuthentication({ optionsJSON }) } });
      notePasskey('held'); await goIn();
    } catch (e) { if ((e as Error).name !== 'NotAllowedError' && (e as Error).name !== 'AbortError') setProblem((e as PortalError).status === 0 ? t.offline : t.passkeyNotWorking); }
    finally { setBusy(false); }
  };
  const setUp = async () => {
    setBusy(true); setProblem(null);
    // Adding a way to sign in asks for proof of its own: the password typed a moment ago (modules/portal/step-up.ts).
    try { await papi('/api/portal/prove', { json: { password: typed.current } }); if (await addPasskey(t.passkeyOther)) await goIn(); }
    catch { setProblem(t.passkeyFailed); }
    finally { setBusy(false); }
  };
  const leads = passkeysHere() && passkeyNote() === 'held';
  if (offering) return (
    <Frame title={t.passkeyOffer}>
      <Typography.Paragraph>{t.passkeysWhat}</Typography.Paragraph>
      {problem && <Alert className="pt-alert" type="error" showIcon title={problem} />}
      <Button type="primary" size="large" block loading={busy} onClick={() => void setUp()}>{t.passkeyAdd}</Button>
      <Button size="large" block className="pt-gate-alt" disabled={busy} onClick={() => { notePasskey('declined'); void goIn(); }}>{t.passkeyNotNow}</Button>
    </Frame>
  );
  if (coding !== null) return (
    <Frame title={t.codeTitle}>
      <Typography.Paragraph>{t.codeTexted}</Typography.Paragraph>
      {problem && <Alert className="pt-alert" type="error" showIcon title={problem} />}
      {sentAgain && <Alert className="pt-alert" type="success" showIcon title={t.codeSent} />}
      <Form layout="vertical" requiredMark={false} onFinish={(v: { code: string }) => void enter(v)}>
        <Form.Item name="code" label={t.recoveryCode} rules={[{ required: true, message: t.codeNeeded }]}><Input size="large" inputMode="numeric" autoComplete="one-time-code" maxLength={8} /></Form.Item>
        {coding > 0 && <Checkbox checked={remember} onChange={(x) => setRemember(x.target.checked)}>{t.rememberDevice(coding)}</Checkbox>}
        <Button type="primary" htmlType="submit" size="large" block loading={busy} className="pt-gate-alt">{t.signIn}</Button>
      </Form>
      <Button size="large" block className="pt-gate-alt" onClick={again}>{t.textMeCode}</Button>
      {passkeysHere() && <Button size="large" block className="pt-gate-alt" loading={busy} onClick={() => void withPasskey()}>{t.usePasskeyInstead}</Button>}
      <Link to="/my/cant-sign-in" className="pt-link pt-gate-alt">{t.cantSignIn}</Link>
    </Frame>
  );
  return (
    <Frame title={t.signIn}>
      {idled && !problem && <Alert className="pt-alert" type="info" showIcon title={hasTyped() ? `${t.signedOutIdle} ${t.typedKept}` : t.signedOutIdle} />}
      {problem && <Alert className="pt-alert" type="error" showIcon title={problem} />}
      {leads && <Button type="primary" size="large" block className="ss-gap-bottom" loading={busy} onClick={() => void withPasskey()}>{t.passkeySignIn}</Button>}
      <Form layout="vertical" size="large" requiredMark={false} onFinish={(values) => void submit(values)}>
        <Form.Item name="email" label={t.email} rules={[{ required: true, message: t.emailNeeded }, { type: 'email', message: t.emailBad }]}><Input type="email" autoComplete="username" /></Form.Item>
        <div className="ss-auth-password">
          <Form.Item name="password" label={t.password} rules={[{ required: true, message: t.passwordNeeded }]}><Input.Password autoComplete="current-password" /></Form.Item>
          <Link to="/my/forgot-password" className="ss-auth-forgot">{t.forgot}</Link>
        </div>
        <Button type={leads ? 'default' : 'primary'} htmlType="submit" block loading={busy}>{t.signIn}</Button>
      </Form>
      {passkeysHere() && !leads && <Button size="large" block className="ss-auth-other" icon={<Icon name="face" size={20} />} disabled={busy} onClick={() => void withPasskey()}>{t.passkeySignIn}</Button>}
      <div className="ss-auth-ways"><Link to="/my/cant-sign-in">{t.cantSignIn}</Link></div>
    </Frame>
  );
}
