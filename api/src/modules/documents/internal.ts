// A marker only this server process knows. Saves of documents, signature requests and drafts made by
// the documents module carry it, so the record rules can tell them from saves made through the
// generic record routes (which may not, for example, create a document without a file).
import { randomBytes } from 'node:crypto';

const MARK = randomBytes(16).toString('hex');

export const internal = <T extends Record<string, unknown>>(values: T): T & { _internal: string } => ({ ...values, _internal: MARK });

/** True when the save came from the documents module. Removes the marker from the values. */
export function takeInternal(next: Record<string, unknown>): boolean {
  const ok = next._internal === MARK;
  delete next._internal;
  return ok;
}
