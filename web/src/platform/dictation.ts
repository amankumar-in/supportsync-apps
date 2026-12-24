// Speaking instead of typing, for every place that takes text: the microphone, each stretch of speech in the order it was said, and what to say when it fails.
// The sound goes to the agency's own speech service and is not kept.
import { useQuery } from '@tanstack/react-query';
import { App } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { startSpeechCapture, type SpeechCapture } from '../modules/visits/speechCapture';

export const useCanDictate = () => useQuery({ queryKey: ['dictation'], queryFn: () => api<{ problem: string | null }>('/api/dictation'), staleTime: 5 * 60_000 }).data?.problem === null;

export function useDictation(onWords: (words: string) => void) {
  const { message } = App.useApp(); const [listening, setListening] = useState(false); const live = useRef<{ stream: MediaStream; capture: SpeechCapture } | null>(null); const asked = useRef(false);
  const words = useRef(onWords); useEffect(() => { words.current = onWords; });
  const release = (how: 'stop' | 'finish') => { asked.current = false; live.current?.capture[how](); live.current?.stream.getTracks().forEach((t) => t.stop()); live.current = null; };
  const stop = () => { release('finish'); setListening(false); };
  useEffect(() => () => release('stop'), []);
  const start = async () => {
    if (asked.current) return; asked.current = true; let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { asked.current = false; void message.error('The microphone is off for this site. Allow it in your browser, and then try again.'); return; }
    // An answer that comes late never lands before the words that were said first.
    let last = Promise.resolve(); let failed = false;
    const capture = await startSpeechCapture(stream, (pcm) => {
      const heard = api<{ text: string }>('/api/dictation', { method: 'POST', body: pcm, headers: { 'Content-Type': 'audio/l16' } }).then((r) => r.text.trim(), (e: unknown) => e instanceof Error ? e : new Error('Dictation failed. Try again.'));
      last = last.then(async () => { const r = await heard; if (r instanceof Error) { if (!failed) { failed = true; void message.error(r.message); release('stop'); setListening(false); } } else if (r) words.current(r); });
    });
    // Closed or stopped while the browser still asked for permission.
    if (!capture || !asked.current) { capture?.stop(); stream.getTracks().forEach((t) => t.stop()); asked.current = false; if (!capture) void message.error('Dictation does not work in this browser. Type instead.'); return; }
    live.current = { stream, capture }; setListening(true);
  };
  return { listening, start, stop };
}
