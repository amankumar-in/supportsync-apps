// Saving what is typed into the plan. Each part goes to its own record a moment after the typing stops; nothing that was changed elsewhere is written
// over, and what could not be saved stays on the page and says so. A new objective or action becomes a record with its first words.
import { restrictedHeader } from '../../../lib/restricted';
import type { JSONContent } from '@tiptap/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API_URL } from '../../../config';
import { activeAgency } from '../../../lib/api';
import { act } from '../../cards/data';
import { errorText } from '../api';
import { lastPlace, saveRow, type GoalRow, type PlanView } from './data';
import { keyOf, plainParts, splitKey } from './plan-doc';

const WAIT = 1200;
export interface Saving { state: 'idle' | 'waiting' | 'saving' | 'failed'; at: string | null; problems: Array<{ key: string; message: string; stale: boolean }>; error: string | null }
const textOf = (b: JSONContent[]): string => b.map((n) => (n.text ?? '') + textOf(n.content ?? [])).join('');

export function useWords({ view, tab, on, refresh, onNew }: { view: PlanView; tab: string; on: boolean; refresh: () => void; /** A new line became this record. */ onNew: (id: string, key: string) => void }) {
  const [saving, setSaving] = useState<Saving>({ state: 'idle', at: null, problems: [], error: null });
  const base = useRef(new Map<string, string>()); const sent = useRef(new Map<string, string>()); const now = useRef(new Map<string, JSONContent[]>()); const dirty = useRef(new Set<string>());
  // A new line that became a record: what is typed there from now on belongs to the record, although the page still shows the line.
  const born = useRef(new Map<string, string>());
  // Saved here at this time by the server's clock. A copy of the plan read before that is older than the page.
  const ahead = useRef(new Map<string, string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null); const busy = useRef<Promise<boolean> | null>(null); const live = useRef({ view, tab, on, refresh, onNew }); useEffect(() => { live.current = { view, tab, on, refresh, onNew }; });
  // What the records say is where the next save starts from, except for the parts this window is still changing.
  const fresh = useMemo(() => plainParts(view), [view]); const readAt = view.read_at;
  useEffect(() => { for (const [k, v] of fresh) if (!dirty.current.has(k) && !((ahead.current.get(k) ?? '') >= readAt)) base.current.set(k, v); }, [fresh, readAt]);

  const again = useRef<() => void>(() => undefined);
  const work = useCallback(async (): Promise<boolean> => {
    const { view: v, tab: t } = live.current; const keys = [...dirty.current]; if (!keys.length) return true; setSaving((s) => ({ ...s, state: 'saving', error: null }));
    const taken = new Map(keys.map((k) => [k, now.current.get(k) ?? []])); let changed = false; let more = false;
    try {
      for (const k of keys.filter((x) => x.startsWith('new:'))) {
        const { id, field } = splitKey(k); const [kind, goalId] = field.split('/') as [string, string]; const words = textOf(taken.get(k)!).trim(); if (!words) { dirty.current.delete(k); continue; }
        let key: string;
        if (kind === 'action') key = keyOf('care_plan_intervention', (await saveRow('care_plan_intervention', undefined, { care_plan_id: v.plan.id, member_id: v.plan.member_id, goal_id: goalId, description: words, responsible_type: 'staff', status: 'planned', position: lastPlace(v.goals.find((g) => g.id === goalId)?.interventions ?? []) })).id, 'description');
        else { const g = v.goals.find((x) => x.id === goalId) as GoalRow; const list = g.objectives ?? []; await saveRow('care_plan_goal', goalId, { objectives: [...list, { text: words, status: 'not_started' }] }); key = keyOf('care_plan_goal', goalId, `objectives.${list.length}`); }
        dirty.current.delete(k); born.current.set(k, key); base.current.set(key, words); const latest = now.current.get(k)!; now.current.set(key, latest); sent.current.set(key, JSON.stringify(latest));
        // Typed on while it was being made: saved with the next round.
        if (textOf(latest).trim() !== words) { dirty.current.add(key); more = true; }
        live.current.onNew(id, key); changed = true;
      }
      const parts = keys.filter((k) => !k.startsWith('new:')).map((k) => ({ ...splitKey(k), was: base.current.get(k) ?? '', doc: taken.get(k)! })); let problems: Saving['problems'] = [];
      if (parts.length) {
        const r = await act<{ at: string; saved: Array<{ key: string; plain: string }>; refused: Saving['problems'] }>('save_document_words', { object: 'care_plan', record_id: v.plan.id, tab: t, parts }); problems = r.refused;
        for (const s of r.saved) { ahead.current.set(s.key, r.at); base.current.set(s.key, s.plain); sent.current.set(s.key, JSON.stringify(taken.get(s.key))); if (JSON.stringify(now.current.get(s.key)) === JSON.stringify(taken.get(s.key))) dirty.current.delete(s.key); }
        // Words that nobody can save stay on the page; they are tried again with the next change.
        for (const x of r.refused) if (JSON.stringify(now.current.get(x.key)) === JSON.stringify(taken.get(x.key))) sent.current.set(x.key, JSON.stringify(taken.get(x.key)));
        changed = true;
      }
      setSaving({ state: problems.length ? 'failed' : 'idle', at: new Date().toISOString(), problems, error: null }); if (changed) live.current.refresh(); if (more) again.current(); return !problems.length;
    } catch (e) { setSaving((s) => ({ ...s, state: 'failed', error: errorText(e) })); return false; }
  }, []);
  /** Saves now and waits for it. False when something is left unsaved. */
  const flush = useCallback(async (): Promise<boolean> => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } while (busy.current) await busy.current; const p = work(); busy.current = p; try { return await p; } finally { if (busy.current === p) busy.current = null; } }, [work]);
  const later = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { timer.current = null; void flush(); }, WAIT); }, [flush]);

  useEffect(() => { again.current = later; }, [later]);

  const onChange = useCallback((doc: JSONContent) => {
    let any = false;
    for (const n of doc.content ?? []) {
      if (n.type !== 'part') continue; const shown = String(n.attrs?.key); const key = born.current.get(shown) ?? shown; const blocks = n.content ?? []; const text = JSON.stringify(blocks); const before = sent.current.get(key) ?? JSON.stringify(now.current.get(key) ?? null);
      if (text === before && !dirty.current.has(key)) { now.current.set(key, blocks); continue; }
      now.current.set(key, blocks); if (!live.current.on) { sent.current.set(key, text); continue; } if (text !== before) { sent.current.set(key, text); dirty.current.add(key); any = true; }
    }
    if (any) { setSaving((s) => (s.state === 'waiting' ? s : { ...s, state: 'waiting' })); later(); }
  }, [later]);
  /** The page as it was opened, so that only what is typed afterwards counts as a change. */
  const start = useCallback((doc: JSONContent) => { for (const n of doc.content ?? []) if (n.type === 'part') { const key = String(n.attrs?.key); if (!dirty.current.has(key)) { now.current.set(key, n.content ?? []); sent.current.set(key, JSON.stringify(n.content ?? [])); } } }, []);
  const mine = useCallback((key: string) => dirty.current.has(key) || key.startsWith('new:') || (ahead.current.get(key) ?? '') >= readAt, [readAt]);
  const was = useCallback((key: string) => [...born.current].find(([, k]) => k === key)?.[0], []);
  const drop = useCallback((id: string) => { for (const k of [...dirty.current]) if (k.startsWith(`new:${id}:`)) dirty.current.delete(k); }, []);
  /** The saved words come back in place of the ones here that could not be saved. */
  const forget = useCallback(() => { dirty.current.clear(); ahead.current.clear(); setSaving((s) => ({ ...s, state: 'idle', problems: [], error: null })); live.current.refresh(); }, []);
  const unsaved = useCallback(() => [...dirty.current].map((k) => textOf(now.current.get(k) ?? [])).filter(Boolean).join('\n\n'), []);

  // Leaving the page: the last words go out at once; the browser asks first when something could not be saved.
  useEffect(() => {
    if (!on) return undefined; const left = dirty.current;
    const send = () => { const parts = [...dirty.current].filter((k) => !k.startsWith('new:')).map((k) => ({ ...splitKey(k), was: base.current.get(k) ?? '', doc: now.current.get(k) ?? [] })); if (!parts.length) return; const v = live.current;
      void fetch(`${API_URL}/api/actions/save_document_words`, { method: 'POST', credentials: 'include', keepalive: true, headers: { 'content-type': 'application/json', ...(activeAgency.get() ? { 'x-agency-id': activeAgency.get()! } : {}), ...restrictedHeader() }, body: JSON.stringify({ object: 'care_plan', record_id: v.view.plan.id, tab: v.tab, parts }) }).catch(() => undefined); };
    const ask = (e: BeforeUnloadEvent) => { if (dirty.current.size) e.preventDefault(); };
    window.addEventListener('beforeunload', ask); window.addEventListener('pagehide', send); return () => { window.removeEventListener('beforeunload', ask); window.removeEventListener('pagehide', send); if (left.size) void flush(); };
  }, [on, flush]);
  return { saving, onChange, start, mine, was, drop, flush, forget, unsaved, keyOf };
}
