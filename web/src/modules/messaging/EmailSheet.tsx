import { useEffect, useRef } from 'react';
import '../../styles/setup.css';

/** The email at the width of a mail program, made smaller as a whole to fit, like the letter. Nothing in it can run: the frame allows no scripts. */
const MAIL = 640;
export function EmailSheet({ html }: { html: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current!; const fit = () => el.style.setProperty('--ap-fit', String(Math.min(1, el.clientWidth / MAIL))); const seen = new ResizeObserver(fit); seen.observe(el); fit(); return () => seen.disconnect(); }, []);
  return <div ref={box} className="ap-mail"><iframe title="Sample email" sandbox="allow-same-origin" srcDoc={html} /></div>;
}
