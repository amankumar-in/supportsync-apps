// Who writes a draft now. One window holds the pen; every other window reads along, sees the name, and may take it over (modules/clinical/pen.ts).
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Input } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { API_URL } from '../../config';
import { activeAgency, api } from '../../lib/api';

export interface Pen { state: 'checking' | 'mine' | 'other' | 'reading'; holder: { id: string; name: string; since: string } | null; tab: string; take: () => void; taking: boolean }
const EVERY = 15_000;

export function usePen(object: 'note' | 'care_plan', id: string, wanted: boolean): Pen {
  // Each open window has its own name, so that one person in two windows does not write over their own words.
  // A window that is only loaded again keeps its name, so that nobody has to take over from themselves. The name is left behind on leaving and
  // taken up on arrival, so a copied window does not get it.
  const kept = `pen:${object}:${id}`; const [tab] = useState(() => { const was = sessionStorage.getItem(kept); sessionStorage.removeItem(kept); return was ?? crypto.randomUUID(); });
  const ask = useCallback((take?: boolean) => api<{ mine: boolean; holder: Pen['holder'] }>('/api/actions/hold_pen', { json: { object, record_id: id, tab, ...(take ? { take } : {}) } }), [object, id, tab]);
  const q = useQuery({ queryKey: ['pen', object, id, tab], queryFn: () => ask(), enabled: wanted, refetchInterval: EVERY, refetchIntervalInBackground: true, gcTime: 0, staleTime: 0 });
  const take = useMutation({ mutationFn: () => ask(true), onSuccess: () => void q.refetch() });
  useEffect(() => {
    if (!wanted) return undefined;
    // Leaving the page puts the pen down at once; a closed laptop loses it after a short quiet time on the server.
    const leave = () => { void fetch(`${API_URL}/api/actions/release_pen`, { method: 'POST', credentials: 'include', keepalive: true, headers: { 'content-type': 'application/json', ...(activeAgency.get() ? { 'x-agency-id': activeAgency.get()! } : {}) }, body: JSON.stringify({ object, record_id: id, tab }) }).catch(() => undefined); };
    const hide = () => { sessionStorage.setItem(kept, tab); leave(); };
    window.addEventListener('pagehide', hide); return () => { window.removeEventListener('pagehide', hide); leave(); };
  }, [object, id, tab, wanted, kept]);
  return { state: !wanted ? 'reading' : !q.data ? 'checking' : q.data.mine ? 'mine' : 'other', holder: q.data?.holder ?? null, tab, take: () => take.mutate(), taking: take.isPending };
}

/** Shown over a draft that somebody else is writing. */
export function PenNotice({ pen, me }: { pen: Pen; me: string }) {
  const { modal } = App.useApp(); if (pen.state !== 'other') return null;
  const self = pen.holder?.id === me; const name = self ? 'You are writing this in another window' : pen.holder ? `${pen.holder.name} is writing this` : 'Somebody else is writing this';
  const ask = () => modal.confirm({ title: 'Take over writing?', content: self ? 'The other window can no longer save.' : `${pen.holder?.name ?? 'The other person'} can no longer save. What is saved so far stays.`, okText: 'Take over', onOk: pen.take });
  return <Alert type="info" showIcon className="ss-gap-bottom" title={name} description="You can read along. New words appear as they are saved." action={<Button loading={pen.taking} onClick={ask}>Take over</Button>} />;
}

/** What a person typed and could not save, so that it is never lost: read it, copy it, then look at the saved version. */
export function useKeptWords() {
  const { modal, message } = App.useApp();
  return (words: string, onShow: () => void) => {
    if (!words.trim()) { onShow(); return; }
    modal.confirm({
      title: 'Your last changes are not saved', width: 640, icon: null, okText: 'Copy and show the saved version', cancelText: 'Stay here',
      content: <Input.TextArea readOnly value={words} autoSize={{ minRows: 4, maxRows: 14 }} aria-label="Your unsaved words" />,
      onOk: async () => { try { await navigator.clipboard.writeText(words); void message.success('Copied'); } catch { void message.error('Could not copy. Select the text and copy it yourself.'); throw new Error('not copied'); } onShow(); },
    });
  };
}
