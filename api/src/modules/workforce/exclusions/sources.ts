// Fetching the official lists: OIG every day without a key, SAM.gov with SupportSync's own key. Medi-Cal has no connection, so a person brings that file.
// Nothing is saved here. Whoever calls keeps the last good copy when this throws.
import { ListProblem, type ListFile, type Source } from './lists.js';

export const PAGES: Record<Source, string> = {
  oig: 'https://oig.hhs.gov/exclusions/downloadables/UPDATED.csv', sam: 'https://sam.gov/data-services/Exclusions/Public%20V2?privacy=Public',
  medical: 'https://data.chhs.ca.gov/dataset/provider-suspended-and-ineligible-list-s-i-list',
};
/** Where a person looks a name up. Medi-Cal has no such page. */
export const SEARCH: Partial<Record<Source, string>> = { oig: 'https://exclusions.oig.hhs.gov/', sam: 'https://sam.gov/search/?index=ex' };
const SAM_FILES = 'https://api.sam.gov/data-services/v1/extracts';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const WAIT = 120_000;

/** Null when nothing changed since the copy in use. */
export async function getOig(lastModified: string | null, get: Fetch = fetch): Promise<ListFile | null> {
  let r: Response; let bytes = new Uint8Array();
  try { r = await get(PAGES.oig, { headers: lastModified ? { 'If-Modified-Since': lastModified } : {}, signal: AbortSignal.timeout(WAIT) }); if (r.status === 200) bytes = new Uint8Array(await r.arrayBuffer()); } catch { throw new ListProblem('We couldn’t reach OIG’s site.'); }
  if (r.status === 304) return null; if (!r.ok) throw new ListProblem(`OIG’s site answered ${r.status}.`);
  const modified = r.headers.get('last-modified'); if (lastModified && modified === lastModified) return null;
  if (!modified) throw new ListProblem('OIG’s site didn’t say how old the file is.');
  return { bytes, fileName: 'UPDATED.csv', sourceDate: new Date(modified).toISOString(), lastModified: modified };
}

/** The name SAM.gov gives the file of a day: 2026-12-27 is SAM_Exclusions_Public_Extract_V2_26361.ZIP. Its day is that of Washington. */
export function samFileName(at: Date): string {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at).split('-').map(Number) as [number, number, number];
  return `SAM_Exclusions_Public_Extract_V2_${String(y).slice(2)}${String((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 864e5).padStart(3, '0')}.ZIP`;
}
/** Today's file, else that of the two days before. The day has few requests, so it never tries again by itself. The key goes in the address, so no error carries the address. */
export async function getSam(key: string, at: Date, lastDownload: string | null, get: Fetch = fetch): Promise<ListFile | null> {
  if (!key) throw new ListProblem('The SAM.gov key is missing.');
  for (let back = 0; back < 3; back++) {
    const fileName = samFileName(new Date(at.getTime() - back * 864e5)); if (fileName.toUpperCase() === (lastDownload ?? '').toUpperCase()) return null;
    let r: Response; try { r = await get(`${SAM_FILES}?api_key=${encodeURIComponent(key)}&fileName=${fileName}`, { signal: AbortSignal.timeout(WAIT) }); } catch { throw new ListProblem('We couldn’t reach SAM.gov.'); }
    if (r.status === 401 || r.status === 403) throw new ListProblem('SAM.gov refused the key. It may have expired.');
    if (r.status === 429) throw new ListProblem('Today’s SAM.gov requests are used up.');
    if (r.ok) { let bytes: Uint8Array<ArrayBuffer>; try { bytes = new Uint8Array(await r.arrayBuffer()); } catch { throw new ListProblem('We couldn’t reach SAM.gov.'); } if (bytes[0] === 0x50 && bytes[1] === 0x4b) return { bytes, fileName }; throw new ListProblem('SAM.gov didn’t send a ZIP file.'); }
    if (r.status !== 400 && r.status !== 404) throw new ListProblem(`SAM.gov answered ${r.status}.`);
  }
  throw new ListProblem('SAM.gov has no file for the last three days.');
}
