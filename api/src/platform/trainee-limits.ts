// Somebody in training prints, downloads and exports nothing about members (WORK-133), whatever an additional role or a copied role would allow. Reading on the
// screen stays, with their name across the page (web/src/shell/AppShell.tsx). One check for every route and named action, so that a new file route is covered
// by its address; the web hides the buttons with `can('take.away')`.
import { HttpError } from '../lib/errors.js';
import { isTraineeRole } from './trainee-grants.js';

/** Addresses that answer with paper or a file. */
const FILES = /\/(?:print|pdf|zip|csv|packet|copy|copy-sheet|cover-sheet|requisition|labels|sheet|worksheet|proof-pack|export|download|original|transcript|report|[\w-]+\.(?:csv|xlsx|ics|pdf))(?:\/|$)/;
/** A calendar in another program is a copy of it outside the product. */
const ACTIONS = /(?:^|_)(?:print|export|download)(?:_|$)|^get_print_contact$|_print$/;
/** Their own papers: the transcript of their courses and their supervision hours. */
const own = (path: string, userId: string) => path === `/api/workforce/training/transcript/${userId}` || path === `/api/workforce/supervision/hours/${userId}/file`;

export const TRAINEE_FILES = 'Trainees read records on the screen. Ask your supervisor for a printed copy or a file.';

export function takesAway(url: string, userId: string): boolean {
  const [path = '', search = ''] = url.split('?'); if (!path.startsWith('/api/') || own(path, userId)) return false;
  if (path.startsWith('/api/actions/')) return ACTIONS.test(path.slice('/api/actions/'.length));
  if (path.startsWith('/api/workforce/supervision/hours/')) return path.endsWith('/file');
  if (/^\/api\/documents\/[^/]+\/content$/.test(path)) { const q = new URLSearchParams(search); return Boolean(q.get('download') || q.get('print')); }
  // The transcript of a video visit is read on the screen; the training transcript of somebody else is a file.
  if (/^\/api\/visits\//.test(path)) return false;
  return FILES.test(path);
}
export function assertTraineeStays(role: { key: string; based_on?: string | null }, url: string, userId: string): void {
  if (isTraineeRole(role) && takesAway(url, userId)) throw new HttpError(403, 'trainee_files', TRAINEE_FILES);
}
/** The same for an action that runs without its address, such as one from the assistant. */
export function assertTraineeAction(ctx: { role: { key: string; based_on?: string | null } }, name: string): void {
  if (isTraineeRole(ctx.role) && ACTIONS.test(name)) throw new HttpError(403, 'trainee_files', TRAINEE_FILES);
}
