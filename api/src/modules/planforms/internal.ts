// A marker only this server process knows: plan form records change only through modules/planforms, never through the
// generic record routes.
import { randomBytes } from 'node:crypto';

const MARK = randomBytes(16).toString('hex');

export const internal = <T extends Record<string, unknown>>(values: T): T & { _internal: string } => ({ ...values, _internal: MARK });

/** True when the save came from the plan forms module. Removes the marker from the values. */
export function takeInternal(next: Record<string, unknown>): boolean {
  const ok = next._internal === MARK;
  delete next._internal;
  return ok;
}
