// The link in a discreet notification (api/src/modules/messaging/discreet.ts): its address does not say what it opens. It goes on to the page of this site that it stands for, and nowhere else.
import { Navigate, useParams } from 'react-router';

/** The page inside this site, or the start of the member website when the link is damaged. */
export function pageOf(to: string): string {
  try { const page = new TextDecoder().decode(Uint8Array.from(atob(to.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))); return /^\/(?![/\\])[^\s]*$/.test(page) && !page.startsWith('/n/') ? page : '/my'; } catch { return '/my'; }
}
export function OpenLink() { const { to = '' } = useParams(); return <Navigate to={pageOf(to)} replace />; }
