// One saver for a draft note: what is typed on the page and what is chosen around it go to the server together, a moment after the last change, so that
// they never disagree. What could not be saved stays on the page and says so.
import { restrictedHeader } from '../../../lib/restricted';
import type { JSONContent } from '@tiptap/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API_URL } from '../../../config';
import { ApiError, activeAgency } from '../../../lib/api';
import { cPatch, errorText } from '../api';
import { onReturn } from '../../../lib/connection';
import { canKeep, holdItem, keep, send as sendKept, takeBack } from '../../../lib/offline';
import type { Answers } from '../forms-eval';
import type { BillingOutlook, NoteRow, NoteView, OverlapWarning } from './data';
import { isNewer } from '../../../ui/document/pen';
import { fieldOf, fromPlain, plainField, plainOf } from './note-doc';

export interface Saving { state: 'idle' | 'dirty' | 'saving' | 'error' | 'conflict' | /** No connection: the words are on this device. */ 'kept'; at: string | null; error: string | null }
const WAIT = 700;
/** What the server takes from a device (api/src/modules/offline/kinds.ts). Anything else waits on the page. */
const OFFLINE = new Set(['narrative', 'member_response', 'plan', 'content', 'type', 'service_date', 'start_time', 'end_time', 'duration_minutes', 'contact_method', 'place_of_service', 'participants', 'goal_links', 'next_steps']);

export function useNoteDraft({ view, tab, on, seen, look }: { view: NoteView; tab: string; on: boolean; /** The newest save the server knows of (the pen asks every few seconds). */ seen: string | null; /** Asks for the note again; the page keeps what is typed. */ look: () => Promise<unknown> }) {
  const id = view.note.id; const [server, setServer] = useState<NoteRow>(view.note); const [local, setLocal] = useState<Partial<NoteRow>>({}); const [warnings, setWarnings] = useState<OverlapWarning[]>(view.warnings);
  const [saving, setSaving] = useState<Saving>({ state: 'idle', at: view.note.autosaved_at, error: null }); const [typed, setTyped] = useState<Record<string, string>>({});
  const [billing, setBilling] = useState(view.billing); const latest = useRef(server); const pending = useRef<Partial<NoteRow>>({}); const docs = useRef(new Map<string, JSONContent[]>()); const sent = useRef(new Map<string, string>()); const dirty = useRef(new Set<string>()); const flight = useRef<Promise<boolean> | null>(null); const timer = useRef<number | undefined>(undefined); const soon = useRef<number | undefined>(undefined);
  // Words the server composed (a mental status paragraph) that this page shows but did not type.
  const [composed, setComposed] = useState<Record<string, number>>({}); const theirs = useRef(new Set<string>()); const live = useRef({ on, tab }); useEffect(() => { live.current = { on, tab }; });
  // Without a connection the words also go into the encrypted store of the device, as one entry that this page holds. The page saves it itself when it can; if the page is closed first, the entry is sent.
  const entry = useRef<{ id: string; free: () => void } | null>(null); const safe = useRef(false);
  // What a field held when the page last had it from the server, while its typed words are still on the way. The server puts them on top of what came meanwhile, such as the end of the visit.
  const known = useRef<Partial<NoteRow>>({}); const nameOf = (field: string) => field.split('.')[0]!;
  const before = (names: Iterable<string>) => Object.fromEntries([...new Set([...names].map(nameOf))].map((k) => [k, (k in known.current ? known.current[k] : latest.current[k]) ?? null]));
  const waiting = () => Object.keys(pending.current).length > 0 || dirty.current.size > 0;
  // Answers go as a whole: the ones typed on the page are always in them.
  const body = () => {
    const patch: Partial<NoteRow> = { ...pending.current }; const parts = [...dirty.current].map((field) => ({ field, doc: docs.current.get(field) ?? [] }));
    if (patch.content) { const content: Answers = { ...patch.content }; for (const [field, doc] of docs.current) if (field.startsWith('content.')) { const words = plainOf(doc); if (words) content[field.slice(8)] = words; else delete content[field.slice(8)]; } patch.content = content; }
    return { patch, parts };
  };
  const keepHere = async (): Promise<boolean> => {
    const n = latest.current; if (!canKeep() || !n.member_id || n.sensitive || (n.sensitive_tags as string[] | null | undefined)?.length) return false; const { patch, parts } = body(); const id0 = entry.current?.id ?? crypto.randomUUID(); entry.current ??= { id: id0, free: holdItem(id0) };
    try {
      const used = await keep('note', { member_id: n.member_id, record_id: id, version: n.updated_at, was: before([...Object.keys(patch), ...parts.map((p) => p.field)]), patch: Object.fromEntries(Object.entries(patch).filter(([k]) => OFFLINE.has(k))), parts }, n._labels?.member_id ?? null, id0); if (used !== id0) { entry.current.free(); entry.current = { id: used, free: holdItem(used) }; }
      return Object.keys(patch).every((k) => OFFLINE.has(k));
    } catch { return false; }
  };
  const letGo = async (saved: boolean) => { const e = entry.current; if (!e) return; entry.current = null; if (saved) await takeBack(e.id); e.free(); if (!saved) void sendKept(); };
  /** The note as the server has it now. Words and choices that are still being typed stay as they are; everything else takes the newer value. */
  const takeIn = (n: NoteRow, sentNow: Partial<NoteRow> = {}) => {
    const old = latest.current; const next: Partial<NoteRow> = {};
    for (const k of new Set([...Object.keys(pending.current), ...[...dirty.current].map(nameOf)])) { const had = k in known.current ? known.current[k] : old[k]; next[k] = k === 'content' ? { ...(had as Answers | null), ...sentNow.content } : k in sentNow ? sentNow[k] : had; }
    known.current = next; latest.current = n;
    for (const [f, d] of docs.current) if (!dirty.current.has(f) && plainField(n, f) !== plainOf(d)) { const doc = fromPlain(plainField(n, f)); docs.current.set(f, doc); sent.current.set(f, JSON.stringify(doc)); theirs.current.add(f); setTyped((now) => ({ ...now, [f]: plainOf(doc) })); setComposed((now) => ({ ...now, [f]: (now[f] ?? 0) + 1 })); }
    setServer(n);
  };
  const save = useCallback(async (keepVersion = false, extra?: Partial<NoteRow>): Promise<boolean> => {
    window.clearTimeout(timer.current); if (flight.current) await flight.current; Object.assign(pending.current, extra); if (!waiting() && !keepVersion) return true;
    const { patch, parts } = body(); const taken = new Map(parts.map((p) => [p.field, JSON.stringify(p.doc)])); const stood = before([...Object.keys(patch), ...parts.map((p) => p.field)]); const was = pending.current; pending.current = {}; dirty.current = new Set(); setSaving((s) => ({ ...s, state: 'saving', error: null }));
    const run = (async () => {
      try {
        const r = await cPatch<{ note: NoteRow; warnings: OverlapWarning[]; billing?: BillingOutlook | null }>(`/notes/${id}/draft`, { patch, parts, version: latest.current.updated_at, was: stood, keepVersion, tab: live.current.tab }, { hold: !canKeep() });
        await letGo(true); for (const [f, d] of taken) sent.current.set(f, d); const plain: Partial<NoteRow> = { ...patch }; for (const p of parts) { const words = plainOf(p.doc); if (p.field.startsWith('content.')) plain.content = { ...plain.content, [p.field.slice(8)]: words }; else plain[p.field] = words || null; }
        takeIn(r.note, plain); setWarnings(r.warnings); if (r.billing !== undefined) setBilling(r.billing); setLocal((now) => Object.fromEntries(Object.entries(now).filter(([k]) => k in pending.current))); setSaving({ state: waiting() ? 'dirty' : 'idle', at: r.note.autosaved_at ?? new Date().toISOString(), error: null }); return true;
      } catch (e) {
        pending.current = { ...was, ...pending.current }; for (const f of taken.keys()) dirty.current.add(f);
        if (e instanceof ApiError && e.status === 0 && (await keepHere())) { safe.current = true; setSaving({ state: 'kept', at: new Date().toISOString(), error: null }); return false; }
        setSaving((s) => ({ ...s, state: e instanceof ApiError && e.status === 409 ? 'conflict' : 'error', error: errorText(e, 'Check your connection.') })); return false;
      } finally { flight.current = null; }
    })();
    flight.current = run; return run;
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps -- what it reads stands in refs
  // The visit was ended on the phone, or a session wrote its words: the open note takes that in by itself and goes on saving.
  useEffect(() => { if (flight.current || !isNewer(view.note.updated_at as string, latest.current.updated_at as string)) return; takeIn(view.note); setWarnings(view.warnings); setBilling(view.billing); }, [view.note.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each newer save
  useEffect(() => { if (on && !flight.current && isNewer(seen, latest.current.updated_at as string)) void look(); }, [seen, on]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each newer save
  const later = useCallback(() => { safe.current = false; setSaving((s) => (s.state === 'dirty' || s.state === 'conflict' ? s : { ...s, state: 'dirty' })); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void save(), WAIT); }, [save]);
  const set = useCallback((patch: Partial<NoteRow>) => { setLocal((now) => ({ ...now, ...patch })); Object.assign(pending.current, patch); later(); }, [later]);
  /** Another small save of this note (a confirmation, a choice about sharing) moved its version on. */
  const adopt = useCallback((version: string, patch: Partial<NoteRow>) => { latest.current = { ...latest.current, ...patch, updated_at: version }; setServer((now) => ({ ...now, ...patch, updated_at: version }) as NoteRow); }, []);
  const fields = (doc: JSONContent) => (doc.content ?? []).filter((n) => n.type === 'part').map((n) => [fieldOf(String(n.attrs?.key)), n.content ?? []] as const);
  const onChange = useCallback((doc: JSONContent) => {
    let any = false;
    for (const [field, blocks] of fields(doc)) { const now = JSON.stringify(blocks); const before = docs.current.has(field) ? JSON.stringify(docs.current.get(field)) : null; docs.current.set(field, blocks); if (before === now || !live.current.on) continue; if (now === sent.current.get(field)) dirty.current.delete(field); else { dirty.current.add(field); any = true; } }
    // The list of what is missing follows a moment later, not with every letter.
    window.clearTimeout(soon.current); soon.current = window.setTimeout(() => setTyped(Object.fromEntries([...docs.current].map(([f, d]) => [f, plainOf(d)]))), 250); if (any) later();
  }, [later]);
  /** The page as it was opened: only what is typed afterwards is a change. */
  const start = useCallback((doc: JSONContent) => { theirs.current.clear(); for (const [field, blocks] of fields(doc)) if (!dirty.current.has(field)) { docs.current.set(field, blocks); sent.current.set(field, JSON.stringify(blocks)); } }, []);
  const note = useMemo<NoteRow>(() => {
    const base = { ...server, ...local } as NoteRow; const content: Answers = { ...(base.content ?? {}) }; let answers = false;
    for (const [f, words] of Object.entries(typed)) { if (!f.startsWith('content.')) base[f] = words || null; else { answers = true; if (words) content[f.slice(8)] = words; else delete content[f.slice(8)]; } }
    return answers ? { ...base, content } : base;
  }, [server, local, typed]);
  const unsaved = () => [...[...dirty.current].map((f) => plainOf(docs.current.get(f) ?? [])), ...Object.values(pending.current).filter((v): v is string => typeof v === 'string' && v.length > 20)].filter(Boolean).join('\n\n');
  const forget = () => { pending.current = {}; dirty.current = new Set(); setLocal({}); void letGo(true); };
  useEffect(() => onReturn(() => { if (waiting()) void save(); }), [save]);
  // Leaving the page: the last words go out at once; the browser asks first when something could not be saved.
  useEffect(() => {
    if (!on) return undefined;
    const send = () => { if (!waiting()) return; void fetch(`${API_URL}/api/clinical/notes/${id}/draft`, { method: 'PATCH', credentials: 'include', keepalive: true, headers: { 'content-type': 'application/json', ...(activeAgency.get() ? { 'x-agency-id': activeAgency.get()! } : {}), ...restrictedHeader() }, body: JSON.stringify({ ...body(), version: latest.current.updated_at, was: before([...Object.keys(pending.current), ...dirty.current]), tab: live.current.tab }) }).catch(() => undefined); };
    const ask = (e: BeforeUnloadEvent) => { if ((waiting() && !safe.current) || flight.current) e.preventDefault(); };
    window.addEventListener('beforeunload', ask); window.addEventListener('pagehide', send);
    return () => { window.removeEventListener('beforeunload', ask); window.removeEventListener('pagehide', send); window.clearTimeout(timer.current); window.clearTimeout(soon.current); if (waiting()) void save().then(() => letGo(false)); else void letGo(true); };
  }, [on, id, save]); // eslint-disable-line react-hooks/exhaustive-deps -- what it reads stands in refs
  return { note, warnings, billing, composed, /** The words here come from the server and are newer than what the page shows. */ isTheirs: (field: string) => theirs.current.has(field), adopt, saving, set, save, onChange, start, unsaved, forget, waiting, /** What this window typed in a part, newer than the copy the page came with. */ typedDoc: (field: string) => docs.current.get(field), textOf: (field: string) => (docs.current.has(field) ? plainOf(docs.current.get(field)!) : plainField(server, field)) };
}
export type NoteDraft = ReturnType<typeof useNoteDraft>;
