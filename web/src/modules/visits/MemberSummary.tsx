// A short summary in plain words for the member, written from the same draft as the note, changed and sent by a person. The Spanish one is a machine
// translation that a named reviewer has to approve before it can go. Precedent: Abridge patient visit summary. Requirements: TELE-131, 132.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import { Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText } from './Ask';
import type { Summaries } from './api';

type One = Summaries['summaries'][number];
export function MemberSummary({ visitId, spanish, canMake }: { visitId: string; spanish: boolean; canMake: boolean }) {
  const { message } = App.useApp(); const client = useQueryClient(); const key = ['visit-summary', visitId]; const q = useQuery({ queryKey: key, queryFn: () => act<Summaries>('get_member_summaries', { visit_id: visitId }), refetchInterval: (x) => (x.state.data?.summaries.some((s) => s.status === 'making') ? 2500 : false) }); const [busy, setBusy] = useState(false);
  if (!q.data?.on) return null; const { summaries, reviewer, reviewers } = q.data; const en = summaries.find((s) => s.language === 'en'); const es = summaries.find((s) => s.language === 'es');
  const go = async (work: () => Promise<unknown>, done?: string) => { setBusy(true); try { await work(); await client.invalidateQueries({ queryKey: key }); if (done) void message.success(done); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  if (!en && !canMake) return null;
  return (
    <Section title="Summary for the member" extra={en && !es && en.status === 'approved' && <Button size="small" loading={busy} onClick={() => void go(() => act('translate_member_summary', { visit_id: visitId }))}>Translate into Spanish</Button>}>
      {!en ? <div className="vv-stack"><p>A short text in plain words that you check and send{spanish ? ', also in Spanish' : ''}.</p><div><Button icon={<Icon name="ai" />} loading={busy} onClick={() => void go(() => act('draft_member_summary', { visit_id: visitId }))}>Draft with AI</Button></div></div> : [en, es].map((s) => s && <Card key={`${s.id}${s.status}`} s={s} busy={busy} go={go} mayApprove={s.language === 'en' || reviewer} reviewers={reviewers} />)}
    </Section>
  );
}
function Card({ s, busy, go, mayApprove, reviewers }: { s: One; busy: boolean; go: (work: () => Promise<unknown>, done?: string) => Promise<void>; mayApprove: boolean; reviewers: number }) {
  const part = s.content?.sections[0]; const [text, setText] = useState(part?.text ?? ''); const language = s.language === 'es' ? 'Spanish' : 'English';
  if (s.status === 'making') return <p role="status">Writing the summary…</p>; if (s.status === 'failed') return <p className="vv-late">{s.problem}</p>; if (!part) return null; const open = s.status === 'ready';
  return (
    <article className="vv-summary" lang={s.language}><header><b>{language}</b><Status tone={open ? 'warn' : 'good'}>{open ? 'Not reviewed' : `Approved by ${s.decided_by ?? ''}`}</Status>{part.items.some((i) => i.translated) && <small>Machine-translated</small>}{s.decided_at && !open && <small>{formatDateTime(s.decided_at)}</small>}</header>
      {open && mayApprove ? <Input.TextArea aria-label={`Summary in ${language}`} autoSize={{ minRows: 4 }} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} /> : <p className="vv-words">{part.text}</p>}
      <div className="vv-row">{open ? (mayApprove ? <Button size="small" loading={busy} disabled={!text.trim()} onClick={() => void go(() => act('approve_member_summary', { summary_id: s.id, text }))}>Approve summary</Button> : <span className="vv-quiet">{reviewers ? 'A Spanish reviewer approves this text.' : 'Your agency has named no Spanish reviewer yet. An administrator does that in the video visit settings.'}</span>) : <Button size="small" loading={busy} onClick={() => void go(() => act('send_member_summary', { summary_id: s.id }), 'Summary sent')}>Send to member</Button>}</div>
    </article>
  );
}
