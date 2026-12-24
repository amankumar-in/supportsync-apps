// Reads DNS records. "Not there" is an answer (an empty list); a name server that does not answer is an error, never "not there".
import { Resolver } from 'node:dns/promises';

export type Found = string[];
interface Names { resolveTxt(host: string): Promise<string[][]>; resolveCname(host: string): Promise<string[]> }
let names: Names = new Resolver({ timeout: 4000, tries: 2 });
/** For tests. */
export const useNames = (n: Names) => { names = n; };
const none = (e: unknown): [] => { const code = (e as { code?: string }).code; if (code === 'ENOTFOUND' || code === 'ENODATA') return []; throw e; };
export const findTxt = async (host: string): Promise<Found> => (await names.resolveTxt(host).catch(none)).map((parts) => parts.join(''));
export const findCname = async (host: string): Promise<Found> => names.resolveCname(host).catch(none);
