// What everybody is told about the service: planned maintenance before and while it runs, and an open incident. One line under the top bar,
// on the sign-in pages and on the member website. Precedents: Statuspage's banner, Slack's notice of planned maintenance.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { API_URL } from '../config';
import { reopened, useClosed } from '../lib/closed';
import { useUpdating } from '../lib/connection';
import { formatClock, formatDate, zoned } from '../lib/format';
import { Icon } from '../ui/Icon';
import '../styles/lock.css';
import { hearSpanish, useSpanish } from '../lib/spanish';

export interface ServiceNotice { /** Nobody can save, all can look up. */ read_only?: boolean; maintenance: Array<{ id: string; title: string; text: string | null; starts_at: string; ends_at: string; closed: boolean; now: boolean }>; incidents: Array<{ id: string; title: string; severity: number }> }
type Lang = 'en' | 'es';
const WORDS = {
  en: { updating: 'Updating, one moment', reading: 'Read-only for now. You can look up, print and export, but not save.', readingPlain: 'You can read everything here, but nothing can be sent or changed right now. Please call if it cannot wait.', planned: 'Planned maintenance', running: 'Maintenance is under way until', closed: 'The app will be closed.', slow: 'Some pages may be slow.', hide: 'Dismiss', status: 'System status', trouble: 'Some pages may not work right now. We are working on it.', to: 'to' },
  es: { updating: 'Actualizando, un momento', reading: 'Por ahora solo se puede leer. Puede buscar, imprimir y descargar, pero no guardar.', readingPlain: 'Aquí puede leer todo, pero por ahora no se puede enviar ni cambiar nada. Llame si no puede esperar.', planned: 'Mantenimiento programado', running: 'Mantenimiento en curso hasta', closed: 'El sitio estará cerrado.', slow: 'Algunas páginas pueden tardar más.', hide: 'Cerrar', status: 'Estado del sistema', trouble: 'Es posible que algunas páginas no funcionen en este momento. Estamos trabajando para resolverlo.', to: 'a' },
};
const HIDDEN = 'ss.maintenanceSeen';
const seen = (): string[] => { try { return JSON.parse(localStorage.getItem(HIDDEN) ?? '[]') as string[]; } catch { return []; } };
const ask = async (): Promise<ServiceNotice> => { const r = await fetch(`${API_URL}/api/status/notice`); hearSpanish(r, true); if (!r.ok) throw new Error('The status could not be read.'); return r.json() as Promise<ServiceNotice>; };

/** The lines themselves. A plan can be dismissed until it starts; what happens now cannot. `plain` leaves out the names we give our incidents. */
export function ServiceLines({ notice, lang = 'en', plain }: { notice: ServiceNotice | undefined; lang?: Lang; plain?: boolean }) {
  const [hidden, setHidden] = useState(seen); const w = WORDS[lang]; if (!notice) return null;
  const hide = (id: string) => { const next = [...hidden, id].slice(-20); localStorage.setItem(HIDDEN, JSON.stringify(next)); setHidden(next); };
  const day = (at: string) => (lang === 'es' ? new Intl.DateTimeFormat('es-US', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${zoned(at).format('YYYY-MM-DD')}T12:00:00Z`)) : formatDate(at)); const moment = (at: string) => `${day(at)}, ${formatClock(at)}`;
  const over = (m: ServiceNotice['maintenance'][number]) => `${moment(m.starts_at)} ${w.to} ${day(m.starts_at) === day(m.ends_at) ? formatClock(m.ends_at) : moment(m.ends_at)}`;
  return <>
    {notice.read_only && <section className="tk-run" aria-label={w.status} role="status"><Icon name="lock" /><span>{plain ? w.readingPlain : w.reading}</span></section>}
    {(plain ? notice.incidents.slice(0, 1) : notice.incidents).map((i) => <section key={i.id} className="tk-run" aria-label={w.status} role="status"><Icon name="warning" /><span>{plain ? w.trouble : i.title}</span>{!plain && <span className="tk-run-do"><a href="/status" target="_blank" rel="noreferrer">{w.status}</a></span>}</section>)}
    {notice.maintenance.filter((m) => m.now || !hidden.includes(m.id)).map((m) => <section key={m.id} className="tk-run" aria-label={w.planned} role="status"><Icon name="settings" />
      <button type="button" className="tk-run-words" onClick={(e) => e.currentTarget.classList.toggle('is-all')}>{m.now ? `${w.running} ${formatClock(m.ends_at)}. ${w.slow}` : `${w.planned}: ${over(m)}. ${m.closed ? w.closed : w.slow}`}{m.text && !plain ? ` ${m.text}` : ''}</button>
      {!m.now && <span className="tk-run-do"><Button size="small" className="tk-run-hide" onClick={() => hide(m.id)}><span>{w.hide}</span><Icon name="close" /></Button></span>}</section>)}
  </>;
}
/** For pages without a sign-in and for the member website, which have no live connection to an agency. */
export function PublicService({ lang: wanted = 'en' }: { lang?: Lang }) {
  const lang = useSpanish<Lang>('public', wanted);
  const query = useQuery({ queryKey: ['service-notice'], queryFn: ask, refetchInterval: 60_000, retry: false }); return <ServiceLines notice={query.data} lang={lang} plain />;
}

/** A new version starts and every request waits for it (lib/connection.ts). What was typed stays, and nothing has to be pressed again. */
export function Updating() {
  const now = useUpdating(); const lang = useSpanish<Lang>('public', document.documentElement.lang === 'es' ? 'es' : 'en');
  // Inside an agency it takes the line of the notices, so it covers no button. Pages without that line show it at the bottom.
  const line = now && document.querySelector('.ss-notices-place') ? document.querySelector('.ss-notices') : null; const words = <span><Icon name="sync" />{WORDS[lang].updating}</span>;
  return line ? createPortal(<div className="ss-updating is-line" role="status">{words}</div>, line) : <div className="ss-updating" role="status">{now && words}</div>;
}

/** The app is closed: the whole page says until when, and opens again by itself. */
export function ClosedPage({ extra }: { extra?: ReactNode }) { const closed = useClosed(); return closed ? <Closed until={closed.until} extra={extra} /> : null; }
function Closed({ until, extra }: { until: string; extra?: ReactNode }) {
  const client = useQueryClient(); const [busy, setBusy] = useState(false); const es = document.documentElement.lang === 'es';
  const look = async () => { setBusy(true); try { const n = await ask(); if (!n.maintenance.some((m) => m.now && m.closed)) { reopened(); void client.invalidateQueries(); } } catch { /* Still down: asked again in half a minute. */ } finally { setBusy(false); } };
  useEffect(() => {
    const root = document.documentElement; root.classList.add('ss-is-locked'); const timer = window.setInterval(() => void look(), 30_000);
    return () => { window.clearInterval(timer); if (!document.querySelector('.ss-lock:not(.is-closed)')) root.classList.remove('ss-is-locked'); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one timer for as long as the page is closed
  }, []);
  return createPortal(
    <div className="ss-lock is-closed" role="dialog" aria-modal="true" aria-labelledby="ss-closed-title"><div className="ss-lock-box">
      <h1 id="ss-closed-title">{es ? 'Cerrado por mantenimiento' : 'Closed for maintenance'}</h1>
      <p className="ss-lock-who">{until ? `${es ? 'Abrimos de nuevo a las' : 'Open again at'} ${formatClock(until)}. ` : ''}{es ? 'Esta página se abrirá sola. Lo que escribió sigue aquí.' : 'This page opens again by itself. What you typed is still here.'}</p>
      <Button size="large" block loading={busy} onClick={() => void look()}>{es ? 'Intentar de nuevo' : 'Try again'}</Button>
      {extra}
    </div></div>, document.body);
}
