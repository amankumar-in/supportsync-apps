import { usePortal } from './context';
// The one card every screen of the member website is made of.
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon } from '../ui/Icon';

export function Card({ title, icon, children, tone }: { title?: ReactNode; icon?: ReactNode; children: ReactNode; tone?: 'plain' | 'do' }) {
  return <section className={`pt-card${tone === 'do' ? ' is-do' : ''}`}>{title && <h2 className="pt-card-title">{icon}{title}</h2>}{children}</section>;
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
