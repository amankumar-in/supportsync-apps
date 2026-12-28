// The search of the console: Cmd or Ctrl and K from any page, or the button in the bar. Pages are found here; agencies, plans and what other parts add come from the
// server, which returns only what this Operator may open and never looks at members. Precedents: the command menus of Linear and Stripe.
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Modal } from 'antd';
import { useEffect, useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { pagesFor, type FindPage } from '../shell/Search';
import { Icon } from '../ui/Icon';
import { capi, errorText } from './api';
import { Problem } from './bits';

interface Hit { name: string; about?: string | null; to: string }
interface Answer { groups: Array<{ key: string; label: string; found: Hit[] }>; missing: string[] }

export function ConsoleSearch({ pages }: { pages: FindPage[] }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return; e.preventDefault(); setOpen(true); };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);
  return <>
    <Button type="text" icon={<Icon name="search" size={20} />} aria-label="Search" title={/Mac|iPhone|iPad/.test(navigator.userAgent) ? 'Search (⌘ K)' : 'Search (Ctrl K)'} aria-haspopup="dialog" onClick={() => setOpen(true)} />
    <Modal open={open} title="Search" footer={null} onCancel={() => setOpen(false)} destroyOnHidden width={640}>{open && <Find pages={pages} onGo={() => setOpen(false)} />}</Modal>
  </>;
}

function Find({ pages, onGo }: { pages: FindPage[]; onGo: () => void }) {
  const [typed, setTyped] = useState(''); const [asked, setAsked] = useState(''); const [at, setAt] = useState(0); const navigate = useNavigate(); const list = useId();
  // The server is asked when the person pauses, not at every letter.
  useEffect(() => { const t = window.setTimeout(() => setAsked(typed.trim()), 200); return () => window.clearTimeout(t); }, [typed]);
  const answer = useQuery<Answer>({ queryKey: ['console-search', asked], queryFn: () => capi<Answer>(`/api/console/search?q=${encodeURIComponent(asked)}`), enabled: asked.length >= 2, staleTime: 30_000 });
  const here = pagesFor(pages, typed); const now = asked.length >= 2 && asked === typed.trim() ? answer.data : undefined;
  const groups = [...(here.length ? [{ key: 'pages', label: 'Pages', found: here.map((p): Hit => ({ name: p.label, about: p.under, to: p.path })) }] : []), ...(now?.groups ?? [])]; const all = groups.flatMap((g) => g.found.map((f, i) => ({ ...f, id: `${list}-${g.key}-${i}` }))); const on = all[Math.min(at, all.length - 1)];
  const go = (to: string) => { onGo(); void navigate(to); };
  const move = (by: number) => { const next = (Math.min(at, all.length - 1) + by + all.length) % all.length; setAt(next); document.getElementById(all[next]!.id)?.scrollIntoView({ block: 'nearest' }); };
  const waits = typed.trim().length >= 2 && !now && !answer.error;
  return <>
    <Input autoFocus allowClear size="large" value={typed} maxLength={100} prefix={<Icon name="search" />} placeholder="Agencies, pages, plans, counties" aria-label="Search the console" role="combobox" aria-expanded={all.length > 0} aria-controls={list} aria-activedescendant={on?.id} aria-autocomplete="list" autoComplete="off"
      onChange={(e) => { setTyped(e.target.value); setAt(0); }}
      onKeyDown={(e) => { if (!all.length || e.nativeEvent.isComposing) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); } else if (e.key === 'Enter' && on) { e.preventDefault(); go(on.to); } }} />
    <Problem error={answer.error ? errorText(answer.error) : null} />
    <div id={list} role="listbox" aria-label="Results" className="pc-found">
      {groups.map((g) => <div key={g.key} role="group" aria-label={g.label}><h3>{g.label}</h3>{g.found.map((f, i) => { const id = `${list}-${g.key}-${i}`; return <div key={id} id={id} role="option" aria-selected={id === on?.id} className={id === on?.id ? 'is-on' : undefined} onMouseMove={() => { const n = all.findIndex((x) => x.id === id); if (n !== at) setAt(n); }} onClick={() => go(f.to)}><span>{f.name}</span>{f.about && <small>{f.about}</small>}</div>; })}</div>)}
    </div>
    <p className="pc-quiet" role="status">{now?.missing.length ? `Could not be searched: ${now.missing.join(', ')}` : waits ? 'Searching' : typed.trim().length >= 2 && !answer.error && !all.length ? `No matches for “${typed.trim()}”` : ''}</p>
  </>;
}
