// Who writes a draft now. One window holds the pen; every other window reads along, sees the name, and may take it over (modules/clinical/pen.ts).
import { restrictedHeader } from '../../lib/restricted';
import { useMutation, useQuery } from '@tanstack/react-query';
import { App, Button, ConfigProvider, Input } from 'antd';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { API_URL } from '../../config';
import { WINDOW_ID } from '../../lib/activity';
import { activeAgency, api } from '../../lib/api';
import { Notice, type Situation } from '../Page';

export type PenObject = 'note' | 'care_plan' | 'form_response' | 'plan_form' | 'case_closing' | 'form_definition';
export interface Pen { state: 'checking' | 'mine' | 'other' | 'reading'; holder: { id: string; name: string; since: string } | null; tab: string; take: () => void; taking: boolean; /** When the draft was last saved, by whomever. Newer than what the page has: something came from elsewhere. */ version: string | null }
const EVERY = 15_000;

export function usePen(object: PenObject, id: string, wanted: boolean): Pen {
  // Each open window has its own name, so that one person in two windows does not write over their own words.
  // A window that is only loaded again keeps its name, so that nobody has to take over from themselves. The name begins with the window's own.
  const kept = `pen:${object}:${id}`; const [tab] = useState(() => { const was = sessionStorage.getItem(kept); sessionStorage.removeItem(kept); return was?.startsWith(WINDOW_ID) ? was : `${WINDOW_ID}:${crypto.randomUUID().slice(0, 8)}`; });
  const ask = useCallback((take?: boolean) => api<{ mine: boolean; holder: Pen['holder']; version: string | null }>('/api/actions/hold_pen', { json: { object, record_id: id, tab, ...(take ? { take } : {}) } }), [object, id, tab]);
  const q = useQuery({ queryKey: ['pen', object, id, tab], queryFn: () => ask(), enabled: wanted, refetchInterval: EVERY, refetchIntervalInBackground: true, refetchOnWindowFocus: 'always', gcTime: 0, staleTime: 0 });
  const take = useMutation({ mutationFn: () => ask(true), onSuccess: () => void q.refetch() });
  useEffect(() => {
    if (!wanted) return undefined;
    // Leaving the page puts the pen down at once; a closed laptop loses it after a short quiet time on the server.
    const leave = () => { void fetch(`${API_URL}/api/actions/release_pen`, { method: 'POST', credentials: 'include', keepalive: true, headers: { 'content-type': 'application/json', ...(activeAgency.get() ? { 'x-agency-id': activeAgency.get()! } : {}), ...restrictedHeader() }, body: JSON.stringify({ object, record_id: id, tab }) }).catch(() => undefined); };
    const hide = () => { sessionStorage.setItem(kept, tab); leave(); };
    window.addEventListener('pagehide', hide); return () => { window.removeEventListener('pagehide', hide); leave(); };
  }, [object, id, tab, wanted, kept]);
  return { state: !wanted ? 'reading' : !q.data ? 'checking' : q.data.mine ? 'mine' : 'other', holder: q.data?.holder ?? null, tab, take: () => take.mutate(), taking: take.isPending, version: q.data?.version ?? null };
}

/** Whether one save is newer than another. */
export const isNewer = (a: string | null | undefined, b: string | null | undefined) => Boolean(a) && (!b || Date.parse(a!) > Date.parse(b));

/** Why a button is off while another window writes. */
export const penReason = (pen: Pen, me: string): string | undefined => pen.state !== 'other' ? undefined : pen.holder?.id === me ? 'You are writing this in another window' : `${pen.holder?.name ?? 'Someone else'} is editing this now`;

/** That somebody else is writing, as one line of the page's one notice. Null while this window writes. */
export function usePenSituation(pen: Pen, me: string): Situation | null {
  const { modal } = App.useApp(); if (pen.state !== 'other') return null;
  const self = pen.holder?.id === me; const name = self ? 'You are writing this in another window' : pen.holder ? `${pen.holder.name} is writing this` : 'Someone else is writing this';
  const ask = () => modal.confirm({ title: 'Take over writing?', content: self ? 'The other window can no longer save.' : `${pen.holder?.name ?? 'The other person'} can no longer save. Saved answers are kept.`, okText: 'Take over', onOk: pen.take });
  return { tone: 'info', title: name, why: self ? 'If you closed that window, this one can write within a minute, or at once with Take over.' : 'You can view it. New text appears as it’s saved.', action: <Button size="small" disabled={false} loading={pen.taking} onClick={ask}>Take over</Button> };
}
/** Shown over a draft that somebody else is writing, on a page without a notice of its own. */
export function PenNotice({ pen, me }: { pen: Pen; me: string }) { const situation = usePenSituation(pen, me); return <Notice of={[situation]} />; }

/** What a person typed and could not save, so that it is never lost: read it, copy it, then look at the saved version. */
export function useKeptWords() {
  const { modal, message } = App.useApp();
  return (words: string, onShow: () => void) => {
    if (!words.trim()) { onShow(); return; }
    modal.confirm({
      title: 'Your last changes are not saved', width: 640, icon: null, okText: 'Copy my text and show the saved version', cancelText: 'Stay here',
      content: <Input.TextArea readOnly value={words} autoSize={{ minRows: 4, maxRows: 14 }} aria-label="Your unsaved text" />,
      onOk: async () => { try { await navigator.clipboard.writeText(words); void message.success('Copied'); } catch { void message.error('Could not copy. Select the text and copy it yourself.'); throw new Error('not copied'); } onShow(); },
    });
  };
}

export interface DocumentPen { pen: Pen; /** Another window writes, or it is not known yet: nothing on this page may change the document. */ reading: boolean; /** Changes when the page should start again from the saved copy. */ copy: string; restart: () => void }
/** One writer for a page that keeps its own copy while typing. Reading along, the saved words come in; getting the pen starts from the newest saved copy. */
export function useDocumentPen(object: PenObject, id: string, writes: boolean, refetch: () => Promise<unknown>, stamp: unknown): DocumentPen {
  const pen = usePen(object, id, writes); const [epoch, setEpoch] = useState(0); const [held, setHeld] = useState(false); const had = useRef(pen.state); const follows = pen.state === 'other' && !held;
  useEffect(() => { if (pen.state !== 'other') return undefined; const t = window.setInterval(() => void refetch(), 5_000); return () => window.clearInterval(t); }, [pen.state, refetch]);
  useEffect(() => { if (pen.state === 'mine' && had.current === 'other') void refetch().then(() => setEpoch((n) => n + 1)); if (pen.state === 'mine') setHeld(true); had.current = pen.state; }, [pen.state, refetch]);
  const restart = useCallback(() => void refetch().then(() => { setHeld(false); setEpoch((n) => n + 1); }), [refetch]);
  return { pen, reading: writes && pen.state !== 'mine', copy: follows ? `${epoch}-${String(stamp)}` : String(epoch), restart };
}
/** The page of a document: the notice on top, and every button and field off while another window writes. */
export function DocumentPage({ pen, me, inside, children }: { pen: DocumentPen; me: string; /** The document stands inside a page or tab that has its own margins. */ inside?: boolean; children: ReactNode }) {
  return <>{pen.pen.state === 'other' && <div className={inside ? undefined : 'ss-page cln-pen'}><PenNotice pen={pen.pen} me={me} /></div>}<ConfigProvider componentDisabled={pen.reading ? true : undefined}>{children}</ConfigProvider></>;
}
