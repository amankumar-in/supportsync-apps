// The passkey step, one page for every place that asks for more than the sign-in so far: the console, an agency that signs in with passkeys, and single sign-on
// without a second step at the provider. It asks right here, says which passkey is meant, and always has a way on: another place, help, or signing out.
// Precedents: Wise's "Approve this action with your passkey" with "Try another way"; Steep's foot with the person.
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { Alert, Button, Spin } from 'antd';
import { lazy, Suspense, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { formatDate } from '../lib/format';
import { addPasskey, askPasskey, deviceWord, passkeysWork, passkeyWorked, useKeyHome, type PasskeyRequest } from '../lib/passkey';
import { leaveAccount, openDoor, pageAsked, type Door as To } from '../lib/sign-in';
import { Icon } from '../ui/Icon';
import { AuthLayout } from './AuthLayout';
import { Door, Doors, Signed } from './auth-parts';
import { useSignInWords } from './auth-words';

const TwoStepCard = lazy(() => import('../modules/setup/TwoStepCard').then((m) => ({ default: m.TwoStepCard })));
interface Confirm {
  name: string; email: string; /** What is still missing. `ask`: this person cannot add it themselves. */ step: 'use' | 'add' | 'ask' | null; console: boolean; /** The agency this step opens. */ place: string | null; /** Signed in with the work account of an agency. */ by_work: boolean;
  passkey: PasskeyRequest | null; keys: Array<{ name: string | null; added: string; synced: boolean }>; /** Only one that stays on a device, such as a security key. */ one_device: boolean; /** A passkey is offered to this person. */ passkeys: boolean; app_allowed: boolean; /** A place that opens without it. */ instead: To | null;
}
export function SignInConfirmPage() {
  const [params, setParams] = useSearchParams(); const navigate = useNavigate(); const client = useQueryClient(); const { w } = useSignInWords(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const home = useKeyHome();
  const next = pageAsked(params.get('next')) ?? '/'; const way = params.get('way'); const show = (to: 'help' | 'app' | null) => { setError(null); const p = new URLSearchParams(params); if (to) p.set('way', to); else p.delete('way'); setParams(p, { replace: true }); };
  const q = useQuery({ queryKey: ['sign-in-confirm', next], gcTime: 0, retry: false, refetchOnWindowFocus: false, queryFn: () => api<Confirm>(`/api/session/confirm?next=${encodeURIComponent(next)}`) }); const d = q.data;
  const goOn = () => { client.clear(); navigate(next, { replace: true }); };
  // Asked again after a refusal: each request for a passkey is good for one answer.
  const run = async (work: () => Promise<boolean>, closed: string) => {
    setBusy(true); setError(null);
    try { if (await work()) { passkeyWorked(); goOn(); return; } setError(closed); }
    catch (e) { setError(e instanceof ApiError && e.code === 'not_signed' ? w.signInAgain : e instanceof Error ? e.message : w.failed); void q.refetch(); }
    finally { setBusy(false); }
  };
  const confirm = () => run(async () => { const answer = await askPasskey(d!.passkey!); if (!answer) return false; await api('/api/session/confirm', { json: { passkey: answer } }); return true; }, w.passkeyClosed);
  if (q.error instanceof ApiError && q.error.status === 401) return <Navigate to={`/sign-in?next=${encodeURIComponent(next)}`} replace />;
  // Nothing is missing (any more). While the authenticator app is set up here, its backup codes stay until the person goes on.
  if (d && !d.step && way !== 'app') return <Navigate to={next} replace />;
  const app = d?.step === 'add' && d.app_allowed && (way === 'app' || !d.passkeys); const set = way === 'app' && d && !d.step; const help = way === 'help' && d?.step === 'use';
  const title = help ? w.noKeyTitle : app || set ? w.appTitle : d?.step === 'add' ? w.addKeyTitle : w.usePasskeyTitle; const place = !d ? '' : d.console ? w.theConsole : d.place ?? w.staff; const key = d?.keys[0];
  const problem = (error || (q.error && !d)) && <Alert type="error" showIcon title={error ?? w.failed} className="ss-gap-bottom" />;
  const note = !passkeysWork() ? <Alert type="info" showIcon title={w.noPasskeys} /> : home ? <Alert type="info" showIcon title={<>{w.passkeyElsewhere(new URL(home).host)} <a href={`${home}/sign-in?next=${encodeURIComponent(next)}`}>{w.openThere}</a></>} /> : null;
  const instead = d?.instead && <Door icon={d.instead.place === 'member' ? 'home' : d.instead.place === 'console' ? 'admin' : 'office'} title={w.openInstead(d.instead.name ?? (d.instead.place === 'member' ? w.member : w.console))} onClick={() => { client.clear(); navigate(openDoor(d.instead!)); }} />;
  return (
    <AuthLayout title={title}>
      {!help && <span className="ss-auth-sign"><Icon name="face" size={24} /></span>}
      <h1 className="ss-auth-title">{title}</h1>
      {q.isPending ? <Spin /> : !d ? <>{problem}<Button size="large" block onClick={() => void q.refetch()}>{w.tryAgain}</Button></> : <>
        {help ? <>
          <ul className="ss-doors">
            {([['phone', w.elsewhereKey, w.elsewhereKeyWhy], ['person', w.othersKey, d.console ? w.othersKeyWhy : w.othersKeyStaff], ['help', w.lostKey, d.console ? w.lostKeyWhy : w.lostKeyStaff]] as const).map(([icon, what, how]) => <li key={what} className="ss-door"><span className="ss-door-mark"><Icon name={icon} size={20} /></span><span className="ss-door-words"><strong>{what}</strong><span>{how}</span></span></li>)}
          </ul>
          <Button size="large" block className="ss-auth-other" icon={<Icon name="back" />} onClick={() => show(null)}>{w.backToPasskey}</Button>
        </> : app || set ? <>
          <p className="ss-auth-lede">{w.appWhy(place)}</p>{problem}
          <Suspense fallback={<Spin />}><TwoStepCard /></Suspense>
          <Button type="primary" size="large" block className="ss-gap-top" loading={q.isFetching} onClick={() => { setError(null); void q.refetch().then((r) => { if (r.data && !r.data.step) goOn(); else setError(w.appFirst); }); }}>{w.verify}</Button>
          {!set && d.passkeys && <div className="ss-auth-ways"><Button type="link" className="ss-auth-link-button" onClick={() => show(null)}>{w.addKeyInstead}</Button></div>}
        </> : d.step === 'ask' ? <><p className="ss-auth-lede">{w.asks(place)}</p>{problem}<Alert type="info" showIcon title={w.askAdmin} />{instead && <Doors label={w.choose}>{instead}</Doors>}</> : d.step === 'use' ? <>
          <p className="ss-auth-lede">{w.asks(place)} {d.by_work ? w.workRight : w.passwordRight}</p>{problem}{note}
          {!note && d.passkey && <Button type="primary" size="large" block autoFocus loading={busy} onClick={() => void confirm()}>{w.usePasskeyNow}</Button>}
          {!note && key && <p className="ss-auth-key"><Icon name="lock" /><span>{w.yourPasskey(key.name)}</span><small>{w.added(formatDate(key.added))}</small></p>}
          <Doors label={w.choose}>{instead}<Door icon="help" title={w.noPasskeyHere} onClick={() => show('help')} /></Doors>
        </> : <>
          <p className="ss-auth-lede">{d.one_device ? w.oneDevice(place) : w.addKeyWhy(place)}</p>{problem}{note}
          {!note && <Button type="primary" size="large" block autoFocus loading={busy} onClick={() => void run(() => addPasskey(deviceWord(), d.one_device), w.addClosed)}>{w.addKey}</Button>}
          {d.app_allowed && <div className="ss-auth-ways"><Button type="link" className="ss-auth-link-button" onClick={() => show('app')}>{w.useAppInstead}</Button></div>}
          {instead && <Doors label={w.choose}>{instead}</Doors>}
        </>}
        <Signed name={d.name} email={d.email} out={w.signOut} onOut={() => void leaveAccount(client).then(() => navigate('/sign-in?reason=out', { replace: true }))} />
      </>}
    </AuthLayout>
  );
}
