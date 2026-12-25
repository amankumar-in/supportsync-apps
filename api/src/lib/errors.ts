import { maskValues } from './safe-log.js';

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const unauthenticated = () => new HttpError(401, 'unauthenticated', 'Sign in to continue.');
export const forbidden = (message = 'Your role does not allow this. An administrator of your agency can change what your role may do.') =>
  new HttpError(403, 'forbidden', message);
export const notFound = (what = 'Record') => new HttpError(404, 'not_found', `${what} not found.`);
export const conflict = (message: string) => new HttpError(409, 'conflict', message);
export const badRequest = (message: string) => new HttpError(400, 'bad_request', message);

/** For a question whose record may be gone or closed to this person: `getRecord(…).catch(ifMissing(null))`. Any other failure (the database is busy, a fault)
 *  is passed on, because "I could not find out" is never "there is none". */
export const ifMissing = <T>(empty: T) => (error: unknown): T => { if (error instanceof HttpError && [401, 403, 404].includes(error.statusCode)) return empty; throw error; };
/** The same for a question the rules may refuse for any reason (a person who left the team, a list that has no such filter). A fault is still passed on. */
export const ifRefused = <T>(empty: T) => (error: unknown): T => { if (error instanceof HttpError && error.statusCode < 500) return empty; throw error; };
/** For a side step that must not undo the main one: the failure is written to the log, not lost. */
export const logFailure = (what: string) => (error: unknown): undefined => { console.error(`${what}:`, error instanceof Error ? maskValues(error.message) : error); return undefined; };

/** A refusal because something has to be put in first, on another page. The screen offers the way there (web/src/shell/FixFirst.tsx), only to who holds `may`. */
export function needs(message: string, fix: { to: string; label: string; may?: string }, field?: string): HttpError {
  return Object.assign(field ? fieldError(field, message) : badRequest(message), { details: { fix } });
}

/** A refusal that names the field to fix, so a form can mark it and the AI can ask for it. */
export function fieldError(path: string, message: string): HttpError {
  const error = new HttpError(400, 'invalid_input', message);
  (error as HttpError & { fields?: Array<{ path: string; message: string }> }).fields = [{ path, message }];
  return error;
}

/** The same for several fields at once, under one sentence. */
export function fieldErrors(message: string, fields: Array<{ path: string; message: string }>): HttpError {
  return Object.assign(new HttpError(400, 'invalid_input', message), { fields });
}

/** Words a person typed are kept whole or refused, never cut. */
export function fits(value: string, max: number, field: string): string {
  if (value.length > max) throw fieldError(field, `Use ${max.toLocaleString('en-US')} characters or fewer.`);
  return value;
}
