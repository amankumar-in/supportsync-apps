// A panel that edits a record says what it held when it was opened. The server then keeps what somebody else changed meanwhile and
// refuses only a field that both changed, instead of the last save writing over the first.
import { useRef } from 'react';

/** `again` marks a new round of editing in a panel that stays open after a save. */
export function useOpened(record: object | null | undefined, again: unknown = null) {
  const held = useRef<{ again: unknown; base: Record<string, unknown> | null }>({ again, base: null });
  if (held.current.again !== again) held.current = { again, base: null };
  held.current.base ??= (record ?? null) as Record<string, unknown> | null;
  return (values: object): Record<string, unknown> => {
    const base = held.current.base; const out = values as Record<string, unknown>;
    return base ? { ...out, _version: base.updated_at, _was: Object.fromEntries(Object.keys(out).map((k) => [k, base[k] ?? null])) } : out;
  };
}
