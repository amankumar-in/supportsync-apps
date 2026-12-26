// The number to call, ready to tap, with what the member said about it. Precedent: Epic Haiku (a number on the visit starts the call). Requirement: TELE-057.
import { formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { VisitView } from './api';

/** A number the member confirmed in this visit goes first; otherwise the one on file that may be called. */
export const numberOf = (v: VisitView): string | null => v.checks.callback?.phone ?? v.member?.call.phone ?? null;
type Call = { phone: string | null; notes: string[]; why: string | null };
export function CallNumber({ v, call }: { v?: VisitView; /** A member of a group: their own number. */ call?: Call }) {
  const of = call ?? v?.member?.call; const phone = call ? call.phone : v ? numberOf(v) : null; if (!phone) return <span>{of?.why ?? 'No phone number is on file.'}</span>; const notes = of?.notes ?? [];
  return <span className="vv-call l-strong l-nowrap"><a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{formatPhone(phone)}</a>{notes.length > 0 && <b>{notes.join(', ')}</b>}</span>;
}

/** The member's language and whether an interpreter is needed: known before the call, not found out in it. */
export function MemberLanguage({ v }: { v: VisitView }) {
  const { option } = useMeta(); const m = v.member; if (!m) return null;
  return <>{m.language ? option('language', m.language)?.label ?? m.language : 'Not recorded'}{m.interpreterNeeded ? ', interpreter needed' : ''}</>;
}
