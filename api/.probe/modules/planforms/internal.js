// A marker only this server process knows: plan form records change only through modules/planforms, never through the
// generic record routes.
import { randomBytes } from 'node:crypto';
const MARK = randomBytes(16).toString('hex');
export const internal = (values) => ({ ...values, _internal: MARK });
/** True when the save came from the plan forms module. Removes the marker from the values. */
export function takeInternal(next) {
    const ok = next._internal === MARK;
    delete next._internal;
    return ok;
}
