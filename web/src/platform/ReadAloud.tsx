// Reads a text aloud with the device's own voice, in the language the text is written in. Nothing leaves the device.
import { PauseCircleOutlined, SoundOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useEffect, useRef, useState } from 'react';

const speech = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
/** Sentences, because some browsers stop a long utterance after about 15 seconds. */
const pieces = (text: string) => text.replace(/[#*_]+/g, ' ').split(/(?<=[.!?:;])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

export function ReadAloud({ text, language, start, stop, size = 'large' }: { text: string; language: 'en' | 'es'; start: string; stop: string; size?: 'large' | 'middle' }) {
  const [on, setOn] = useState(false);
  const run = useRef(0);
  useEffect(() => () => { run.current += 1; speech?.cancel(); }, [text]);
  if (!speech || !text.trim()) return null;
  const toggle = () => {
    run.current += 1;
    speech.cancel();
    if (on) { setOn(false); return; }
    const mine = run.current;
    const parts = pieces(text);
    const voice = speech.getVoices().find((v) => v.lang.toLowerCase().startsWith(language));
    const next = (index: number) => {
      if (mine !== run.current) return;
      if (index >= parts.length) { setOn(false); return; }
      const words = new SpeechSynthesisUtterance(parts[index]);
      words.lang = language === 'es' ? 'es-US' : 'en-US';
      if (voice) words.voice = voice;
      words.onend = () => next(index + 1);
      words.onerror = () => { if (mine === run.current) setOn(false); };
      speech.speak(words);
    };
    setOn(true);
    next(0);
  };
  return <Button size={size} icon={on ? <PauseCircleOutlined /> : <SoundOutlined />} aria-pressed={on} onClick={toggle}>{on ? stop : start}</Button>;
}
