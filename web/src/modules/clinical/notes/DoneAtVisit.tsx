// What the staff member did for the member at this visit, over an empty narrative, and the narrative drafted from it. The list comes from the records and stands
// without AI too; the text goes into the note's own field, where it is theirs to change. It never says what the member said.
import { useQuery } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../cards/data';
import { Spark } from '../../assistant/Panel';
import { useAiButtons } from '../../ai/WriteWithAi';
import '../../../styles/ai.css';

export function DoneAtVisit({ noteId, goals, empty, onText }: { noteId: string; goals: string[]; empty: boolean; onText: (text: string) => void }) {
  const ai = useAiButtons(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [wrote, setWrote] = useState(false);
  const q = useQuery({ queryKey: ['note-done', noteId], queryFn: () => act<{ done: Array<{ label: string; path: string | null }> }>('done_at_visit', { note_id: noteId }), staleTime: 30_000 }); const done = q.data?.done ?? [];
  if (!done.length || (!empty && !wrote)) return null;
  const draft = async () => { setBusy(true); try { const r = await act<{ text: string }>('draft_note_from_visit', { note_id: noteId, goals }); setWrote(true); onText(r.text); } catch (e) { void message.error(e instanceof Error ? e.message : 'The AI could not write this.'); } finally { setBusy(false); } };
  if (wrote && !empty) return <p className="ai-write-line" role="status"><span className="ai-spark"><Spark /></span><span>AI draft, not reviewed. Add what the member said and how the visit went.</span><Button type="link" size="small" onClick={() => { setWrote(false); onText(''); }}>Undo</Button></p>;
  return (
    <div className="ai-done">
      <p>Recorded at this visit</p>
      <ul className="ai-points">{done.map((d) => <li key={`${d.label}${d.path}`}>{d.path ? <Link to={d.path} target="_blank">{d.label}</Link> : d.label}</li>)}</ul>
      {ai && <Button size="small" icon={<Spark />} loading={busy} onClick={() => void draft()}>Draft the narrative from this</Button>}
    </div>
  );
}
