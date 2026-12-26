import { Result } from 'antd';
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

/** The level of a heading that stands alone on some pages ("This link is not available") and under the page's title on others: 1 where the page has no other top
 *  heading, 2 where it has. Every page has exactly one top heading (WCAG 1.3.1, 2.4.6). */
export function useHeadingLevel(ref: RefObject<HTMLElement | null>): 1 | 2 {
  const [level, setLevel] = useState<1 | 2>(2);
  useLayoutEffect(() => {
    if (ref.current?.closest('[role=dialog]')) return;
    const others = [...document.querySelectorAll<HTMLElement>('h1, [role=heading][aria-level="1"]')].filter((h) => h !== ref.current && h.getClientRects().length); setLevel(others.length ? 2 : 1);
  }, [ref]);
  return level;
}
export function PageMessageTitle({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null); const level = useHeadingLevel(ref);
  // A page that is only this message is also its main part.
  useLayoutEffect(() => { const whole = ref.current?.closest<HTMLElement>('.ant-result'); if (whole && !document.querySelector('main, [role=main]')) whole.setAttribute('role', 'main'); }, []);
  return <span ref={ref} role="heading" aria-level={level}>{children}</span>;
}

/** A page behind a personal link that did not open: the same picture, one heading and one sentence on every such page, so that somebody who was sent a link
 *  sees at once that the link is the matter and whom to ask. The words stay the page's own (they are read in two languages). Precedent: the expired-link pages of Calendly, DocuSign and Stripe. */
export function LinkStopped({ title, why, action }: { title: ReactNode; why?: ReactNode; action?: ReactNode }) {
  return <Result status="warning" title={<PageMessageTitle>{title}</PageMessageTitle>} subTitle={why || undefined} extra={action} />;
}
