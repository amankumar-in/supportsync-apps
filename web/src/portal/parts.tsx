// The one card every screen of the member website is made of.
import type { ReactNode } from 'react';

export function Card({ title, icon, children, tone }: { title?: ReactNode; icon?: ReactNode; children: ReactNode; tone?: 'plain' | 'do' }) {
  return <section className={`pt-card${tone === 'do' ? ' is-do' : ''}`}>{title && <h2 className="pt-card-title">{icon}{title}</h2>}{children}</section>;
}
