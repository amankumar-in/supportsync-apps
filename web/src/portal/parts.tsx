// The one card every screen of the member website is made of.
import { App, Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon, type IconName } from '../ui/Icon';
import { papi } from './api';
import { usePortal } from './context';
import { say } from './say';

export function Card({ title, icon, children, tone, mark, small, none }: { title?: ReactNode; icon?: ReactNode; children: ReactNode; tone?: 'plain' | 'do'; mark?: IconName; small?: boolean; none?: boolean }) {
  return <section className={`pt-card${tone === 'do' ? ' is-do' : ''}${none ? ' is-none' : small ? ' is-small' : ''}`}>{title && <h2 className="pt-card-title">{mark ? <span className="pt-row-icon"><Icon name={mark} size={24} /></span> : icon}{title}</h2>}{children}</section>;
}

/** The one way back on every page: an arrow and where it goes. A step inside a page gives `onClick` instead of `to`. */
export function BackLink({ label, to, onClick }: { label: string; to?: string; onClick?: () => void }) {
  const words = <><Icon name="back" size={20} /> {label}</>;
  return to ? <Link to={to} className="pt-back-link">{words}</Link> : <button type="button" className="pt-back-link" onClick={onClick}>{words}</button>;
}

/** What staff typed stays as written; a Spanish reader is told that it is in English only. */
export function Typed() {
  const { t, lang } = usePortal();
  return lang === 'es' ? <span className="pt-meta pt-typed">{t.inEnglish}</span> : null;
}

/** Where the words stand in English for somebody who reads Spanish: a call in their own language instead. */
export function InEnglish() {
  const { t } = usePortal(); const { message } = App.useApp(); const [asked, setAsked] = useState(false); const [busy, setBusy] = useState(false);
  const call = () => { setBusy(true); papi('/api/portal/language/call', { json: {} }).then(() => setAsked(true)).catch((e: unknown) => { void message.error(say(e, t)); }).finally(() => setBusy(false)); };
  return <div className="pt-row pt-english"><span className="pt-meta">{t.inEnglish}</span>{asked ? <span className="pt-ok" role="status">{t.callAsked}</span> : <Button loading={busy} icon={<Icon name="phone" />} onClick={call}>{t.callMyLanguage}</Button>}</div>;
}
