// What went wrong, in the member's language when the server could not be reached.
import type { PortalError } from './api';

export const say = (error: unknown, t: { offline: string; problem: string }) => { const e = error as PortalError; return e?.status === 0 ? t.offline : e?.message || t.problem; };
