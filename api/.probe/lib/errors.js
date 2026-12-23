export class HttpError extends Error {
    statusCode;
    code;
    constructor(statusCode, code, message) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
    }
}
export const unauthenticated = () => new HttpError(401, 'unauthenticated', 'Sign in to continue.');
export const forbidden = (message = 'You do not have permission to do this.') => new HttpError(403, 'forbidden', message);
export const notFound = (what = 'Record') => new HttpError(404, 'not_found', `${what} not found.`);
export const conflict = (message) => new HttpError(409, 'conflict', message);
export const badRequest = (message) => new HttpError(400, 'bad_request', message);
/** For a question whose record may be gone or closed to this person: `getRecord(…).catch(ifMissing(null))`. Any other failure (the database is busy, a fault)
 *  is passed on, because "I could not find out" is never "there is none". */
export const ifMissing = (empty) => (error) => { if (error instanceof HttpError && [401, 403, 404].includes(error.statusCode))
    return empty; throw error; };
/** The same for a question the rules may refuse for any reason (a person who left the team, a list that has no such filter). A fault is still passed on. */
export const ifRefused = (empty) => (error) => { if (error instanceof HttpError && error.statusCode < 500)
    return empty; throw error; };
/** For a side step that must not undo the main one: the failure is written to the log, not lost. */
export const logFailure = (what) => (error) => { console.error(`${what}:`, error instanceof Error ? error.message : error); return undefined; };
/** A refusal that names the field to fix, so a form can mark it and the AI can ask for it. */
export function fieldError(path, message) {
    const error = new HttpError(400, 'invalid_input', message);
    error.fields = [{ path, message }];
    return error;
}
