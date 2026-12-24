// "Write with AI" beside a long text field. The text lands in the field, with the person's own words one click away. The owner approved its picture.
import { useQuery } from '@tanstack/react-query';
import { App, Button, ConfigProvider, Tooltip } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { act } from '../cards/data';
import { SuggestSteps } from './SuggestSteps';
import { Spark, useAssistant } from '../assistant/Panel';
import '../../styles/ai.css';

export type Place = 'note' | 'form' | 'referral' | 'message' | 'compliance' | 'letter' | 'template' | 'task' | 'billing' | 'month';
export interface AiSettings { buttons: boolean; drafts: Record<string, boolean>; kinds: Array<{ key: string; label: string }> }
export const useAiSettings = () => useQuery({ queryKey: ['assistant', 'ai-settings'], queryFn: () => act<AiSettings>('get_ai_settings', {}), staleTime: 5 * 60_000 });
/** Whether the buttons are there for this person at all. */
export function useAiButtons(): boolean { const on = useAssistant().data?.problem === null; const s = useAiSettings(); return on && s.data?.buttons === true; }
/** The member's own words are never written by software, so such a field has no button. */
export const isOwnWords = (field: string, label: string) => /member_(words|response)|own_words|quote|signature|attest/i.test(field) || /own words|member.{0,3}s words|in the member|quote|member response|signature/i.test(label);

interface Props {
  /** The page has a place of its own for next steps: every field here is running text. */ textOnly?: boolean;
  place: Place; recordId?: string | null; memberId?: string | null; field: string; name: string; value: string; onChange: (v: string) => void; /** The label as the form shows it. */ label: ReactNode; children: ReactNode; /** Care plan goals ticked on the note. */ goals?: () => Array<{ goal_id: string; progress_note?: string | null; status?: string | null; progress_pct?: number | null }>; /** Other fields on the screen. */ around?: () => Record<string, string>;
  /** Without words the text can come from what the record holds. */ canStartEmpty?: boolean; off?: boolean; className?: string;
}
type How = 'write' | 'shorter' | 'again';
/** The label row with the button, the field, and the line under it once the AI wrote. */
export function WriteWithAi({ textOnly, place, recordId, memberId, field, name, value, onChange, label, children, around, goals, canStartEmpty, off, className }: Props) {
  const buttons = useAiButtons(); const { message } = App.useApp(); const [busy, setBusy] = useState<How | null>(null); const [wrote, setWrote] = useState<{ words: string; text: string } | null>(null); const [mine, setMine] = useState(false); const now = useRef(value); useEffect(() => { now.current = value; }, [value]);
  const { componentDisabled } = ConfigProvider.useConfig(); const shown = buttons && !off && !componentDisabled && !isOwnWords(field, name); const words = value ?? '';
  // A field for next steps takes a list: the AI proposes items there and the person keeps or removes each one.
  const steps = !textOnly && place === 'note' && Boolean(recordId) && /plan|next.?steps|follow.?up/i.test(`${field} ${name}`); const hasSource = steps && !off && (Object.entries(around?.() ?? {}).some(([k, v]) => k !== name && k !== field && v.trim() !== '') || (goals?.().length ?? 0) > 0);
  const run = async (how: How) => {
    const start = wrote && how !== 'write' ? wrote.words : words; const seen = now.current; setBusy(how);
    try {
      const r = await act<{ text: string }>('write_with_ai', { place, record_id: recordId ?? null, member_id: memberId ?? null, field, label: name, words: start, around: around?.() ?? null, goals: goals?.() ?? null, how, before: how === 'write' ? null : wrote?.text ?? null });
      // Typed on while the AI wrote: the person's text stays.
      if (now.current !== seen) { void message.info('You changed the text, so the AI’s version was not used.'); return; } setWrote({ words: start, text: r.text }); setMine(false); onChange(r.text);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'The AI could not write this.'); } finally { setBusy(null); }
  };
  const undo = () => { if (!wrote) return; onChange(wrote.words); setWrote(null); setMine(false); }; const empty = !words.trim() && !canStartEmpty;
  return (
    <div className={`ai-write${className ? ` ${className}` : ''}`}>
      <div className="ai-write-head">{label}<div className="ai-write-act">{shown && steps && hasSource && <SuggestSteps recordId={recordId!} field={field} name={name} value={words} onChange={onChange} around={around} goals={goals} />}{shown && !wrote && !(steps && empty) && <Tooltip title={empty ? 'Enter or dictate a few words first' : undefined}><Button size="small" icon={<Spark />} loading={busy === 'write'} disabled={empty} onClick={() => void run('write')}>Write with AI</Button></Tooltip>}</div></div>
      {children}
      {wrote && <div className="ai-write-line" role="status"><span className="ai-spark"><Spark /></span><span>Written with AI{wrote.words.trim() ? ' from your words' : ''}. Check it before you {place === 'message' ? 'send it' : place === 'template' ? 'save it' : place === 'note' ? 'sign' : 'save'}.</span>
        {wrote.words.trim() && <Button type="link" size="small" onClick={() => setMine(!mine)}>{mine ? 'Hide my words' : 'Show my words'}</Button>}<Button type="link" size="small" loading={busy === 'shorter'} disabled={busy !== null} onClick={() => void run('shorter')}>Shorter</Button><Button type="link" size="small" loading={busy === 'again'} disabled={busy !== null} onClick={() => void run('again')}>Try again</Button><Button type="link" size="small" disabled={busy !== null} onClick={undo}>Undo</Button></div>}
      {wrote && mine && <blockquote className="ai-mine">{wrote.words}</blockquote>}
    </div>
  );
}
