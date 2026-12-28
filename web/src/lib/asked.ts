import { useSearchParams } from 'react-router';
/** A window of a page that its address can open: ?add=allergy opens "Add allergy" on the health record, from a menu, a task or an email, also when that page already stands there.
 *  Closing it takes the word out of the address, so that a reload or Back does not open it a second time. */
export function useAsked(what: string, key = 'add'): [boolean, () => void, () => void] {
  const [params, setParams] = useSearchParams(); const on = params.get(key) === what;
  const set = (open: boolean) => setParams((was) => { const next = new URLSearchParams(was); if (open) next.set(key, what); else next.delete(key); return next; }, { replace: true });
  return [on, () => set(false), () => set(true)];
}
