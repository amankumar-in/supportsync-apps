// A member's number, to press. With a safe number on file that is the one the screen offers to press, named so; the other number stays readable, named, and is no link.
// Precedent: the contact card of Quo and of the phone's own contacts, where one number is marked as the one to use.
import { formatPhone } from '../lib/format';
import { dialOf, noteLook, otherNotes, phoneNotes, safeNotes } from '../lib/phone-note';

export function Dial({ of, id, none = 'No phone' }: { of: Record<string, unknown>; /** The record whose page asks how the call went (ActivityTimeline). */ id?: string; none?: string }) {
  const { dial, safe, other } = dialOf(of); const notes = phoneNotes(of, 'phone');
  if (!dial) return <span>{none}</span>;
  const link = <a href={`tel:${dial.replace(/[^\d+]/g, '')}`} data-dial={id} onClick={(e) => e.stopPropagation()}>{formatPhone(dial)}</a>;
  if (!safe) return <span>{link}{notes.length > 0 && <b className={noteLook(notes)}>{notes.join(', ')}</b>}</span>;
  // Two parts side by side, so that a head that separates its facts (or makes them pills on a phone) treats each as one. Each number carries only its own marks.
  const own = safeNotes(of); const others = otherNotes(of);
  return <><span>Safe number{'\u00a0'}{link}{own.length > 0 && <b className={noteLook(own)}>{own.join(', ')}</b>}</span>{' '}{other && <span className="ss-dial-other">Other number {formatPhone(other)}{others.length > 0 && <b className={noteLook(others)}>{others.join(', ')}</b>}</span>}</>;
}
