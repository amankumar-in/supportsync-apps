// The page a payment link opens. A link that was sent asks for the date of birth before it says an amount; no page names a person or a service.
// The test processor has its buttons here; a real processor shows its own page. Precedent: text-to-pay with a second check in patient payment products.
import { useQuery } from '@tanstack/react-query';
import { Button, ConfigProvider, Skeleton } from 'antd';
import esES from 'antd/locale/es_ES';
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { useDark } from '../../../lib/appearance';
import { formatPhone } from '../../../lib/format';
import { BirthDate } from '../../../platform/BirthDate';
import { buildTheme } from '../../../theme';
import { Nothing, Notice } from '../../../ui/Page';
import { LanguageSwitch, PublicFrame } from '../../calendar/public/PublicFrame';
import '../../../styles/pay.css';
import { useSpanish } from '../../../lib/spanish';

type Lang = 'en' | 'es';
interface Pay { agency: string; phone: string | null; amount: number | null; needs_check: boolean; status: string; test: boolean }
const W = {
  en: { gone: 'This payment link is not valid', call: 'Call the office for a new one.', unknown: 'Open the message that sent you here and call the office named in it.', ring: (number: string) => `Call ${number}`, wrong: 'Something went wrong. Try again.', prove: 'Is this link for you?', why: 'Enter the date of birth of the person this bill is for.', next: 'Continue', need: 'Enter the whole date of birth.', left: (n: number) => (n === 1 ? 'That does not match. You can try once more.' : `That does not match. You can try ${n} more times.`), title: 'Your payment', test: 'Test payment page', testWhy: 'No money moves.', yes: 'Test: approve payment', no: 'Test: decline card', none: 'You can’t pay here right now', noneWhy: 'Call the office to pay.', paid: (a: string) => `Thank you. We received ${a}.`, close: 'You can close this page.', failed: 'The payment did not go through', failedWhy: 'Nothing was taken.', again: 'Try again', expired: 'This link has expired', locked: 'This link is closed', lockedWhy: 'The date of birth did not match too many times. Call the office for a new link.', back: 'This payment was refunded' },
  es: { gone: 'Este enlace de pago no es válido', call: 'Llame a la oficina para pedir uno nuevo.', unknown: 'Abra el mensaje que le trajo aquí y llame a la oficina que se nombra en él.', ring: (number: string) => `Llamar al ${number}`, wrong: 'Algo salió mal. Inténtelo de nuevo.', prove: '¿Este enlace es para usted?', why: 'Escriba la fecha de nacimiento de la persona de esta factura.', next: 'Continuar', need: 'Escriba la fecha de nacimiento completa.', left: (n: number) => (n === 1 ? 'No coincide. Puede intentarlo una vez más.' : `No coincide. Puede intentarlo ${n} veces más.`), title: 'Su pago', test: 'Página de pago de prueba', testWhy: 'No se mueve dinero.', yes: 'Prueba: aprobar el pago', no: 'Prueba: rechazar la tarjeta', none: 'Ahora no puede pagar aquí', noneWhy: 'Llame a la oficina para pagar.', paid: (a: string) => `Gracias. Recibimos ${a}.`, close: 'Puede cerrar esta página.', failed: 'El pago no se realizó', failedWhy: 'No se cobró nada.', again: 'Intentar de nuevo', expired: 'Este enlace venció', locked: 'Este enlace está cerrado', lockedWhy: 'La fecha de nacimiento no coincidió demasiadas veces. Llame a la oficina para pedir un enlace nuevo.', back: 'Este pago fue reembolsado' },
};
// The proof is kept for this visit only, so that a reload does not ask again.
const kept = (token: string) => { try { return sessionStorage.getItem(`pay:${token}`); } catch { return null; } };
const keep = (token: string, key: string) => { try { sessionStorage.setItem(`pay:${token}`, key); } catch { /* Private window: the page asks again. */ } };

export function PayPage() { const { token = '' } = useParams(); return <Payment key={token} token={token} />; }
function Payment({ token }: { token: string }) {
  const navigate = useNavigate(); const dark = useDark(); const [wanted, setLang] = useState<Lang>(navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en'); const lang = useSpanish('billing', wanted); const t = W[lang]; const [key, setKey] = useState(() => kept(token)); const base = `/api/public/pay/${token}`;
  const [born, setBorn] = useState<string | null>(null); const [busy, setBusy] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null); const headers = { 'x-language': lang };
  const q = useQuery({ queryKey: ['public-pay', token, key], queryFn: () => api<Pay>(base, { headers: { ...headers, ...(key ? { 'x-pay-check': key } : {}) } }), retry: false, placeholderData: (before) => before }); const p = q.data; const dollars = p?.amount === null || p?.amount === undefined ? '' : p.amount.toLocaleString(lang === 'es' ? 'es-US' : 'en-US', { style: 'currency', currency: 'USD' });
  const run = async (name: string, work: () => Promise<void>) => { setBusy(name); setProblem(null); try { await work(); } catch (e) { setProblem(e instanceof ApiError && lang === 'en' ? e.message : t.wrong); } finally { setBusy(null); } };
  const check = () => (born ? run('check', async () => { const r = await api<{ key?: string; left?: number; closed?: boolean }>(`${base}/check`, { json: { date_of_birth: born }, headers }); if (r.key) { keep(token, r.key); setKey(r.key); } else if (r.closed) await q.refetch(); else setProblem(t.left(r.left ?? 1)); }) : setProblem(t.need));
  const test = (outcome: 'approved' | 'declined') => run(outcome, async () => { await api(`${base}/test`, { json: { outcome, key }, headers }); await q.refetch(); });
  const again = () => run('again', async () => { const r = await api<{ url: string; key: string | null }>(`${base}/again`, { json: { key }, headers }); const next = new URL(r.url); if (r.key) keep(next.pathname.split('/').at(-1)!, r.key); if (next.origin === window.location.origin) navigate(next.pathname); else window.location.assign(r.url); });
  const say = (status: 'success' | 'error' | 'warning' | 'info', title: string, sub: string, extra?: ReactNode) => <Nothing sign={status === 'success' ? 'ok' : status === 'info' ? 'info' : 'warning'} title={title} action={extra}>{sub}</Nothing>;
  // A link that takes nothing any more still leads to a person: the office's number, to tap.
  const ring = p?.phone ? <Button type="primary" size="large" href={`tel:${p.phone.replace(/[^+\d]/g, '')}`}>{t.ring(formatPhone(p.phone))}</Button> : undefined;
  const wrong = <Notice of={[problem && { tone: 'bad', title: problem }]} />;
  const body = !p ? null : p.status === 'locked' ? say('warning', t.locked, t.lockedWhy, ring) : p.status === 'expired' ? say('warning', t.expired, t.call, ring) : p.needs_check ? (
    <form className="calb-checkin calb-intro" onSubmit={(e) => { e.preventDefault(); void check(); }}><h1>{t.prove}</h1><p>{t.why}</p>{wrong}<div className="pay-form"><BirthDate lang={lang} value={born} onChange={setBorn} shared /><Button type="primary" size="large" block htmlType="submit" loading={busy === 'check'}>{t.next}</Button></div></form>
  ) : p.status === 'succeeded' ? say('success', t.paid(dollars), t.close) : p.status === 'failed' ? <>{say('error', t.failed, t.failedWhy, <Button type="primary" size="large" loading={busy === 'again'} onClick={() => void again()}>{t.again}</Button>)}{wrong}</> : p.status === 'pending' ? (
    <div className="calb-checkin calb-intro"><h1>{t.title}</h1><p className="pay-amount">{dollars}</p><Notice of={[problem && { tone: 'bad', title: problem }, p.test ? { tone: 'warn', title: t.test, why: t.testWhy } : { tone: 'info', title: t.none, why: t.noneWhy }]} />
      {p.test && <div className="pay-form"><Button type="primary" size="large" block loading={busy === 'approved'} onClick={() => void test('approved')}>{t.yes}</Button><Button size="large" block loading={busy === 'declined'} onClick={() => void test('declined')}>{t.no}</Button></div>}</div>
  ) : say('info', t.back, t.close);
  return (
    <ConfigProvider theme={buildTheme(undefined, dark, false)} {...(lang === 'es' ? { locale: esES } : {})}>
      <PublicFrame sheet="narrow" agency={{ name: p?.agency ?? '' }} lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />}>{q.isPending ? <Skeleton active /> : q.error && !p ? say('warning', t.gone, t.unknown) : body}</PublicFrame>
    </ConfigProvider>
  );
}
