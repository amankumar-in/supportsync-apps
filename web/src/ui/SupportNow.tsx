// How to get help now, for a member or visitor who wrote something that may mean danger: call or text 988, call 911, the agency's own line. It opens over the page the moment the answer arrives, whatever became of the form or message.
// Precedent: the support panel that Instagram and Pinterest open over a page when somebody writes about hurting themselves: one plain sentence, then buttons that call or text.
import { Button, Modal } from 'antd';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { cardOnPage, onSupport, onWindow, setWindowOpen, standingCard, windowOpen, type Support } from '../lib/support';
import '../styles/support-now.css';

const WORDS = {
  en: { title: 'You can talk to someone now', lead: 'If you or someone else is in danger, call 911. For someone to talk to, call or text 988. It is free, private and open day and night.', call988: 'Call 988', text988: 'Text 988', call911: 'Call 911', own: 'Call our crisis line:', told: 'We told your care team.', close: 'Close' },
  es: { title: 'Puede hablar con alguien ahora', lead: 'Si usted u otra persona está en peligro, llame al 911. Para hablar con alguien, llame al 988 y oprima 2, o envíe AYUDA al 988. Es gratis, privado y funciona de día y de noche.', call988: 'Llamar al 988', text988: 'Enviar AYUDA al 988', call911: 'Llamar al 911', own: 'Llamar a nuestra línea de crisis:', told: 'Avisamos a su equipo de atención.', close: 'Cerrar' },
};

export function SupportCard({ lang, support, inPage }: { lang: 'en' | 'es'; support: Support; inPage?: boolean }) {
  const t = WORDS[lang]; const card = useRef<HTMLElement>(null); const over = useSyncExternalStore(onWindow, windowOpen); const wait = Boolean(inPage) && over;
  useEffect(() => (inPage && card.current ? cardOnPage(card.current) : undefined), [inPage]);
  return (
    <section ref={card} hidden={wait} className="sn-card" lang={lang} role={inPage ? 'status' : undefined}>
      {inPage && <h2>{t.title}</h2>}
      <p>{t.lead}</p>
      <div className="sn-do l-grid l-g8 l-one">
        <Button type="primary" size="large" block href="tel:988">{t.call988}</Button>
        <Button size="large" block href={lang === 'es' ? 'sms:988?&body=AYUDA' : 'sms:988'}>{t.text988}</Button>
        <Button size="large" block href="tel:911">{t.call911}</Button>
        {support.line && <Button size="large" block href={`tel:${support.line.replace(/[^\d+]/g, '')}`}><span>{t.own} <span className="l-nowrap">{support.line}</span></span></Button>}
      </div>
      {support.told && <p className="sn-told">{t.told}</p>}
    </section>
  );
}

/** Stands once in the frame of every page for members and visitors. */
export function SupportNow({ lang }: { lang: 'en' | 'es' }) {
  const [support, setSupport] = useState<Support | null>(null);
  useEffect(() => onSupport((s) => { const card = standingCard(); if (card) card.scrollIntoView({ block: 'center', behavior: 'smooth' }); else { setWindowOpen(true); setSupport(s); } }), []);
  const close = () => { setSupport(null); setWindowOpen(false); };
  useEffect(() => () => setWindowOpen(false), []);
  return <Modal open={support !== null} title={WORDS[lang].title} width={440} zIndex={1200} onCancel={close} footer={<Button size="large" onClick={close}>{WORDS[lang].close}</Button>}>{support && <SupportCard lang={lang} support={support} />}</Modal>;
}
