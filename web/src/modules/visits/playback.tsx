// Playing a recording from any place in it. The sound comes with the sign-in and is kept only while the page is open; every play is written to the
// audit trail by the server. One player for the transcript, for the passage behind a sentence of a draft and for a dictation.
// Precedents: Abridge linked evidence, Otter playback in step with the words. Requirements: TELE-087, 098, 109.
import { Button, Select } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../ui/Icon';
import { fetchBytes } from '../documents/api';
import { errorText } from './Ask';
import { clock, type DraftPassage, type Passage } from './api';

export interface Playback { /** What is loaded, by its address. */ path: string | null; at: number; length: number; playing: boolean; busy: boolean; problem: string | null; speed: number; play: (path: string, at?: number, until?: number) => Promise<void>; toggle: () => void; seek: (at: number) => void; setSpeed: (x: number) => void }
export function usePlayback(): Playback {
  const audio = useRef<HTMLAudioElement | null>(null); const urls = useRef(new Map<string, string>()); const until = useRef<number | null>(null); const wanted = useRef('');
  const [path, setPath] = useState<string | null>(null); const [at, setAt] = useState(0); const [length, setLength] = useState(0); const [playing, setPlaying] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [speed, setSpeedState] = useState(1); const rate = useRef(1);
  useEffect(() => {
    const a = new Audio(); audio.current = a; const kept = urls.current;
    a.ontimeupdate = () => { setAt(a.currentTime); if (until.current !== null && a.currentTime >= until.current) { until.current = null; a.pause(); } }; a.onplay = () => setPlaying(true); a.onpause = () => setPlaying(false); a.onended = () => setPlaying(false);
    a.ondurationchange = () => { if (Number.isFinite(a.duration)) setLength(a.duration); }; return () => { a.pause(); a.removeAttribute('src'); for (const u of kept.values()) URL.revokeObjectURL(u); kept.clear(); };
  }, []);
  const play = useCallback(async (next: string, from = 0, to?: number) => {
    const a = audio.current!; setProblem(null); wanted.current = next; let url = urls.current.get(next);
    if (!url) { setBusy(true); try { const f = await fetchBytes(next); url = URL.createObjectURL(new Blob([f.data], { type: f.type })); urls.current.set(next, url); } catch (e) { setProblem(errorText(e, 'The audio could not be loaded.')); return; } finally { setBusy(false); } }
    if (wanted.current !== next) return; if (a.src !== url) { a.src = url; setLength(0); setPath(next); } until.current = to ?? null; a.currentTime = from; a.playbackRate = rate.current; await a.play().catch(() => setProblem('This browser could not play the sound.'));
  }, []);
  const toggle = useCallback(() => { const a = audio.current!; until.current = null; if (a.paused) void a.play().catch(() => undefined); else a.pause(); }, []); const seek = useCallback((x: number) => { until.current = null; audio.current!.currentTime = x; setAt(x); }, []); const setSpeed = useCallback((x: number) => { rate.current = x; setSpeedState(x); if (audio.current) audio.current.playbackRate = x; }, []);
  return useMemo(() => ({ path, at, length, playing, busy, problem, speed, play, toggle, seek, setSpeed }), [path, at, length, playing, busy, problem, speed, play, toggle, seek, setSpeed]);
}

/** Play, the place in the sound, and the speed. `seconds` is the length on file: a recorded file often does not know its own. */
export function Player({ p, path, seconds }: { p: Playback; path: string; seconds: number | null }) {
  const here = p.path === path; const total = seconds ?? (here ? p.length : 0); const at = here ? p.at : 0;
  return (
    <div className="vv-player">
      <Button shape="circle" loading={p.busy} icon={<Icon name={here && p.playing ? 'pause' : 'play'} on />} aria-label={here && p.playing ? 'Pause' : 'Play'} onClick={() => (here ? p.toggle() : void p.play(path))} />
      <input type="range" min={0} max={Math.max(1, total)} step={1} value={Math.min(at, Math.max(1, total))} aria-label="Position" aria-valuetext={clock(at)} onChange={(e) => (here ? p.seek(Number(e.target.value)) : void p.play(path, Number(e.target.value)))} />
      <span>{clock(at)} / {total ? clock(total) : '?'}</span>
      <Select aria-label="Speed" size="small" value={p.speed} onChange={p.setSpeed} options={[0.75, 1, 1.25, 1.5, 2].map((x) => ({ value: x, label: `${x}×` }))} />
      {p.problem && <p className="vv-late" role="alert">{p.problem}</p>}
    </div>
  );
}

const LANG: Record<string, string> = { es: 'Spanish', en: 'English' };
/** What was said, line by line. The line that is heard now is marked and kept in sight; the time of a line plays it. */
export function Lines({ lines, p, path, find, tools }: { lines: Passage[]; p?: Playback; path?: string | null; find?: string; tools?: (n: number) => ReactNode }) {
  const now = p && path && p.path === path ? lines.reduce((best, l, i) => (l.at <= p.at + 0.2 ? i : best), -1) : -1; const row = useRef<HTMLLIElement>(null); const mixed = new Set(lines.map((l) => l.language).filter(Boolean)).size > 1;
  useEffect(() => { if (p?.playing) row.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [now, p?.playing]);
  const word = find?.trim().toLowerCase() ?? '';
  return (
    <ol className="vv-lines l-list">{lines.map((l, i) => (!word || `${l.speaker} ${l.text}`.toLowerCase().includes(word)) && (
      <li key={`${l.at}-${i}`} ref={i === now ? row : undefined} className={i === now ? 'is-now' : undefined} lang={l.language ?? undefined}>
        {p && path ? <button type="button" onClick={() => void p.play(path, l.at)} aria-label={`Play from ${clock(l.at)}`}>{clock(l.at)}</button> : <time>{clock(l.at)}</time>}
        <div><b>{l.speaker || 'Unknown speaker'}{mixed && l.language && <small> {LANG[l.language] ?? l.language}</small>}</b><p>{word ? <Marked text={l.text} word={word} /> : l.text}</p></div>{tools?.(i)}
      </li>
    ))}</ol>
  );
}
function Marked({ text, word }: { text: string; word: string }) {
  const out: ReactNode[] = []; const low = text.toLowerCase(); let from = 0; for (let i = low.indexOf(word); i >= 0; i = low.indexOf(word, from)) { out.push(text.slice(from, i), <mark key={i}>{text.slice(i, i + word.length)}</mark>); from = i + word.length; } out.push(text.slice(from)); return <>{out}</>;
}

/** The passages behind one sentence, each with a button that plays exactly that part. */
export function Evidence({ passages, from, p, pathOf }: { passages: DraftPassage[]; from: string[]; p: Playback; pathOf: (x: DraftPassage) => string | null }) {
  const list = from.map((id) => passages.find((x) => x.id === id)).filter((x): x is DraftPassage => Boolean(x));
  if (!list.length) return <p className="vv-quiet">The source transcript was deleted.</p>;
  return <ul className="vv-evidence l-list l-grid l-g8">{list.map((x) => { const path = pathOf(x); const now = path !== null && p.path === path && p.playing && p.at >= x.at - 0.3 && p.at <= x.end + 0.3; return <li key={x.id} lang={x.language ?? undefined}>{path && <Button size="small" type="text" loading={p.busy && p.path !== path} icon={<Icon name={now ? 'pause' : 'play'} />} aria-label={now ? 'Pause' : `Play from ${clock(x.at)}`} onClick={() => (now ? p.toggle() : void p.play(path, x.at, x.end + 0.5))} />}<div><small>{x.speaker}, {clock(x.at)}</small><q>{x.text}</q></div></li>; })}</ul>;
}
