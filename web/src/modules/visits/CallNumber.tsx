// The number to call, ready to tap, with what the member said about it. Precedent: Epic Haiku (a number on the visit starts the call). Requirement: TELE-057.
import { formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { VisitView } from './api';

/** A number the member confirmed in this visit goes first; otherwise the one on file that may be called. */
export const numberOf = (v: VisitView): string | null => v.checks.callback?.phone ?? v.member?.call.phone ?? null;
export function CallNumber({ v }: { v: VisitView }) {
  const phone = numberOf(v); if (!phone) return <span>{v.member?.call.why ?? 'No phone number is on file.'}</span>; const notes = v.member?.call.notes ?? [];
  return <span className="vv-call"><a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{formatPhone(phone)}</a>{notes.length > 0 && <b>{notes.join(', ')}</b>}</span>;
}

/** The member's language and whether an interpreter is needed: known before the call, not found out in it. */
export function MemberLanguage({ v }: { v: VisitView }) {
  const { option } = useMeta(); const m = v.member; if (!m) return null;
  return <>{m.language ? option('language', m.language)?.label ?? m.language : 'Not recorded'}{m.interpreterNeeded ? ', interpreter needed' : ''}</>;
}
