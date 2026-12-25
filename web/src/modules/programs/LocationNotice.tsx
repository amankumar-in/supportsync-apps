// The wording members get before the location of a visit is recorded. One person writes it, another approves it; until then the wording in use stays and, without any, no location is recorded.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { Nothing, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { Ask } from './Ask';

type Language = 'english' | 'spanish';
interface Wording { id: string; language: Language; words: string; written_by: string; written_at: string; approved_by: string | null; approved_at: string | null; mine: boolean }
const NAME: Record<Language, string> = { english: 'English', spanish: 'Spanish' };

export function LocationNotice() {
  const q = useQuery({ queryKey: ['visit-location-notice'], queryFn: () => act<{ can_edit: boolean; can_approve: boolean; items: Wording[] }>('show_visit_location_notice', {}) }); const { message } = App.useApp(); const [writing, setWriting] = useState<Language | null>(null); const [busy, setBusy] = useState<string | null>(null);
  if (q.error) return <Section title="Notice to members about location"><Nothing title="The notice could not be loaded." /></Section>; const d = q.data; if (!d) return null;
  const approve = async (w: Wording) => { setBusy(w.id); try { await act('approve_visit_location_notice', { id: w.id }); void message.success('Notice approved'); await q.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'This could not be saved. Try again.'); } finally { setBusy(null); } };
  const latest = (l: Language) => d.items.find((x) => x.language === l && !x.approved_at) ?? d.items.find((x) => x.language === l);
  return (
    <Section title="Notice to members about location">
      {(['english', 'spanish'] as const).map((l) => {
        const own = d.items.filter((x) => x.language === l);
        return (
          <article key={l} className="pr-notice">
            <header><h3>{NAME[l]}</h3>{d.can_edit && <Button size="small" onClick={() => setWriting(l)}>{own.length ? 'Change wording' : 'Write notice'}</Button>}</header>
            {own.length === 0 && <p className="pr-quiet">None</p>}
            {own.map((w) => <div key={w.id}><p className="pr-words">{w.words}</p><p className="pr-quiet">{w.approved_at ? <Status tone="good">In use</Status> : <Status tone="warn">Waiting for approval</Status>} Written by {w.written_by} on {formatDate(w.written_at)}{w.approved_by ? `, approved by ${w.approved_by} on ${formatDate(w.approved_at)}` : ''}</p>
              {!w.approved_at && d.can_approve && !w.mine && <Button data-saves size="small" loading={busy === w.id} onClick={() => void approve(w)}>Approve wording</Button>}</div>)}
          </article>
        );
      })}
      {writing && <Ask title={`${NAME[writing]} notice`} ok="Send for approval" done="Notice waits for approval" wide initial={{ words: latest(writing)?.words }} onClose={() => { setWriting(null); void q.refetch(); }} run={(v) => act('write_visit_location_notice', { language: writing, words: String(v.words) })}>
        <Form.Item name="words" label="Wording" rules={[{ required: true, whitespace: true, message: 'Wording is required.' }]}><Input.TextArea autoSize={{ minRows: 6 }} maxLength={4000} placeholder="What is recorded, when, why, and who sees it" /></Form.Item>
      </Ask>}
    </Section>
  );
}
