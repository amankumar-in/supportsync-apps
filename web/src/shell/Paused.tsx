// What SupportSync has paused, why, and what to do meanwhile: a line in the bell for the people it concerns, and the offer to leave a send waiting.
// Precedents: Statuspage's component notice, Gmail's Outbox.
import { useQuery } from '@tanstack/react-query';
import { Button, Modal } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { act } from '../lib/act';
import { answerPausedWith } from '../lib/paused';
import { Icon } from '../ui/Icon';
import '../styles/lock.css';

interface Paused { key: string; name: string; message: string; instead: string; to: { label: string; path: string } | null }
/** What is paused, in the bell: nobody at an agency can change it, so it takes no line above the page. Each one says what to do meanwhile. */
export function PausedLines() {
  const query = useQuery({ queryKey: ['paused-services'], queryFn: () => act<{ paused: Paused[] }>('list_paused_services'), refetchInterval: 30_000, retry: false });
  return <>
    {(query.data?.paused ?? []).map((p) => <section key={p.key} className="tk-run is-inside" aria-label={`${p.name} paused`} role="status"><Icon name="warning" /><span>{p.message.replace(/[.\s]*$/, '.')} {p.instead}</span>{p.to && <span className="tk-run-do"><Link to={p.to.path}>{p.to.label}</Link></span>}</section>)}
  </>;
}

export function PausedServices() {
  const [about, setAbout] = useState<string | null>(null); const done = useRef<((yes: boolean) => void) | null>(null);
  useEffect(() => { answerPausedWith((message) => new Promise((resolve) => { done.current = resolve; setAbout(message); })); return () => answerPausedWith(null); }, []);
  const finish = (yes: boolean) => { setAbout(null); done.current?.(yes); done.current = null; };
  return <>
    <Modal open={about !== null} title="Not sent" okText="Send when it’s back" cancelText="Close" onOk={() => finish(true)} onCancel={() => finish(false)} width={440} zIndex={1150} footer={<><Button onClick={() => finish(false)}>Close</Button><Button type="primary" onClick={() => finish(true)}>Send when it’s back</Button></>}>
      <p>{about}</p><p>You can leave it waiting for up to 7 days. We’ll notify you when it’s sent.</p>
    </Modal>
  </>;
}
