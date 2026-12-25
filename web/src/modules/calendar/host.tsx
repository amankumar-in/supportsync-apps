// What every calendar screen shares: the actions (move, cancel, undo, conflict dialog), the full
// editor and the details panel. Wrap a screen in <CalHost> and use useCalHost() to open them.
import { Drawer, Grid, Spin } from 'antd';
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CalActionsProvider } from './actions';
import type { CalEvent, Draft } from './types';

const EventEditor = lazy(() => import('./EventEditor').then((m) => ({ default: m.EventEditor })));
const EventDetails = lazy(() => import('./EventDetails').then((m) => ({ default: m.EventDetails })));

export type EditorTarget = { draft: Partial<Draft>; tab?: 'details' | 'find' } | { eventId: string; duplicate?: boolean };
export interface CalHostApi {
  /** Opens the full editor for a new entry. Anything passed is filled in (member, staff, times…). */
  newEntry: (draft?: Partial<Draft>) => void;
  /** Opens the full editor for an existing entry (its instance_id). */
  editEvent: (instanceId: string) => void;
  /** Opens a copy of an entry in the editor so the date and time can be changed before saving. */
  duplicateInEditor: (instanceId: string) => void;
  /** Shows an entry's details with its actions. */
  showEvent: (event: CalEvent) => void;
  closeDetails: () => void;
  editorOpen: boolean;
}
const Context = createContext<CalHostApi | null>(null);
export function useCalHost(): CalHostApi {
  const value = useContext(Context);
  if (!value) throw new Error('useCalHost outside CalHost');
  return value;
}

function Inner({ children }: { children: ReactNode }) {
  const screens = Grid.useBreakpoint();
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [details, setDetails] = useState<CalEvent | null>(null);
  const newEntry = useCallback((draft: Partial<Draft> = {}) => { setDetails(null); setEditor({ draft }); }, []);
  const editEvent = useCallback((instanceId: string) => { setDetails(null); setEditor({ eventId: instanceId }); }, []);
  const duplicateInEditor = useCallback((instanceId: string) => { setDetails(null); setEditor({ eventId: instanceId, duplicate: true }); }, []);
  const closeDetails = useCallback(() => setDetails(null), []);
  const value = useMemo<CalHostApi>(() => ({ newEntry, editEvent, duplicateInEditor, showEvent: setDetails, closeDetails, editorOpen: Boolean(editor) }), [newEntry, editEvent, duplicateInEditor, closeDetails, editor]);
  const phone = !screens.md;
  const beside = !phone && Boolean(details);
  useEffect(() => {
    document.body.classList.toggle('cal-side-open', beside);
    return () => document.body.classList.remove('cal-side-open');
  }, [beside]);
  const body = details ? <Suspense fallback={<div className="ss-center-block"><Spin /></div>}><EventDetails key={details.instance_id} event={details} onClose={closeDetails} /></Suspense> : null;
  return (
    <Context.Provider value={value}>
      {children}
      {phone
        ? <Drawer open={Boolean(details)} placement="bottom" onClose={closeDetails} closable={false} className="cal-sheet" size="auto" destroyOnHidden>{body}</Drawer>
        : <Drawer open={Boolean(details)} placement="right" onClose={closeDetails} mask={false} closable={false} size={420} className="cal-side" destroyOnHidden>{body}</Drawer>}
      <Suspense fallback={null}>{editor && <EventEditor target={editor} onClose={() => setEditor(null)} />}</Suspense>
    </Context.Provider>
  );
}

export function CalHost({ children }: { children: ReactNode }) {
  return <CalActionsProvider><Inner>{children}</Inner></CalActionsProvider>;
}
