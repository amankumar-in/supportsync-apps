// “The AI is working”, one look for every place where it writes: moving color round the card and over the lines where the words will come, what it is
// doing right now in words, how long it has been at it, and a way to stop. Precedent: Gmail's Gemini (color running over the lines to come) and Grok
// (“Thinking · 2s”), both on Mobbin. Under reduced motion the colors stand still; the words and the time still say that it goes on.
import { Button } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '../ui/Icon';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function Elapsed({ from }: { from: number }) {
  const [seconds, setSeconds] = useState(from);
  useEffect(() => { const start = Date.now() - from * 1000; const t = setInterval(() => setSeconds(Math.round((Date.now() - start) / 1000)), 1000); return () => clearInterval(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- counted from the moment the card appeared
  // Not read out: a screen reader is told what changes in words, not every second.
  return <span className="ai-work-time" aria-hidden>{clock(Math.max(0, seconds))}</span>;
}

export function AiWorking({ words, seconds = 0, lines = 3, onStop, note }: { /** What is being done now, such as “Writing goal 2”. Never a guess. */ words: string; /** How long it has been at it already. */ seconds?: number; /** The lines to come: about as many as the text will have, none for a line by itself. */ lines?: 0 | 1 | 2 | 3; onStop?: () => void; note?: ReactNode }) {
  return (
    <div className={lines ? 'ai-work' : 'ai-work is-line'}>
      <div className="ai-work-head"><Icon name="ai" size={20} className="ss-icon-ai" /><span className="ai-work-words" role="status">{words}</span><Elapsed from={seconds} />{onStop && <Button type="text" size="small" onClick={onStop}>Stop</Button>}</div>
      {lines > 0 && <div className="ai-work-lines" aria-hidden>{Array.from({ length: lines }, (_, i) => <i key={i} />)}</div>}
      {note && <p className="ai-work-note">{note}</p>}
    </div>
  );
}
