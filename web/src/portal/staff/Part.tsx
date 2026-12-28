import type { ReactNode } from 'react';
import '../../styles/member-papers.css';
/** One part of the card "Member website": a small title, at most one quiet button at its right, and its rows. */
export function Part({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return <section className="mpp-part" aria-label={title}><header><h3>{title}</h3>{extra}</header>{children}</section>;
}
