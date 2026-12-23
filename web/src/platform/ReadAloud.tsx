// Reads a text aloud with the device's own voice, in the language the text is written in. Nothing leaves the device: a voice
// that a browser speaks through an outside service is not used.
import { PauseCircleOutlined, SoundOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const speech = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
/** Sentences, because some browsers stop a long utterance after about 15 seconds. */
const pieces = (text: string) => text.replace(/[#*_]+/g, ' ').split(/(?<=[.!?:;])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const deviceVoice = (language: string) => speech?.getVoices().find((v) => v.localService && v.lang.toLowerCase().startsWith(language));

export function ReadAloud({ text, language, start, stop, size = 'large', fallback = null }: { text: string; language: 'en' | 'es'; start: string; stop: string; size?: 'large' | 'middle'; /** Shown where the device has no voice for the language. */ fallback?: ReactNode }) {
  const [on, setOn] = useState(false);
  // The list of voices arrives a moment after the page on some devices.
  const [, setListed] = useState(0);
  const run = useRef(0);
  useEffect(() => () => { run.current += 1; speech?.cancel(); }, [text]);
  useEffect(() => {
    const listed = () => setListed((n) => n + 1);
    speech?.addEventListener?.('voiceschanged', listed);
    return () => speech?.removeEventListener?.('voiceschanged', listed);
  }, []);
  if (!text.trim()) return null;
  const voice = deviceVoice(language);
  if (!speech || !voice) return <>{fallback}</>;
  const toggle = () => {
    run.current += 1;
    speech.cancel();
    if (on) { setOn(false); return; }
    const mine = run.current;
    const parts = pieces(text);
    const next = (index: number) => {
      if (mine !== run.current) return;
      if (index >= parts.length) { setOn(false); return; }
      const words = new SpeechSynthesisUtterance(parts[index]);
      words.lang = language === 'es' ? 'es-US' : 'en-US';
      words.voice = voice;
      words.onend = () => next(index + 1);
      words.onerror = () => { if (mine === run.current) setOn(false); };
      speech.speak(words);
    };
    setOn(true);
    next(0);
  };
  return <Button size={size} icon={on ? <PauseCircleOutlined /> : <SoundOutlined />} aria-pressed={on} onClick={toggle}>{on ? stop : start}</Button>;
}
