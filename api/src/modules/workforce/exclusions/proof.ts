// The record of a check as a PDF: who was looked up, in which copy of which list, what came back, and who it was compared with. Made from what the check saved.
// Precedent: the search certificate of ProviderTrust. It never calls itself a government page.
import { PDFDocument } from '@cantoo/pdf-lib';
import { DEFAULT_ZONE } from '../../../lib/agency-date.js';
import type { Ctx } from '../../../lib/context.js';
import { saveTagged } from '../../../lib/tagged-pdf.js';
import { usDay, usMonth } from '../../../lib/words.js';
import { documentToPdf, plainBlocks, type Block } from '../../documents/doc-pdf.js';
import { addImage } from '../../documents/library.js';
import { letterheadOf } from '../../setup/brand.js';
import { LIST_TITLE, type ListVersion, type Match, type Source } from './lists.js';

export const NOT_GOVERNMENT = 'Made by SupportSync from the official list. This is not a government page.';
export interface Decision { result: 'not_a_match' | 'confirmed_match'; note: string; by: string; at: string }
export interface CheckFacts { person: string; source: Source; names: string[]; result: 'no_match' | 'possible_match'; matches: Match[]; version: ListVersion; at: string; by: string; decision?: Decision | null; /** The agency brought the file for this one check. */ ownFile?: boolean }

export const moment = (iso: string, zone: string | null | undefined) => new Date(iso).toLocaleString('en-US', { timeZone: zone ?? DEFAULT_ZONE, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
/** "November 2026" for the Medi-Cal list, which comes by the month, and a day for the others. */
export const listDateWords = (source: Source, sourceDate: string): string => { const d = new Date(sourceDate).toLocaleDateString('en-CA', { timeZone: DEFAULT_ZONE }); return source === 'medical' ? usMonth(d) : usDay(d); };
const RESULT = { no_match: 'No match', possible_match: 'Possible match', not_a_match: 'Not the same person', confirmed_match: 'Confirmed match' } as const;
export const personWords = (m: Match['record']): string => `${[m.first, m.middle, m.last].filter(Boolean).join(' ') || m.business}${m.aka ? ` (also ${m.aka.replaceAll(' | ', ', ')})` : ''}`;
export const placeWords = (m: Match['record']): string => m.address || [m.city, m.state].filter(Boolean).join(', ') || 'Not listed';

export async function checkPdf(ctx: Ctx, f: CheckFacts): Promise<Buffer> {
  const zone = ctx.agency.timezone; const d = f.decision;
  const blocks: Block[] = [];
  if (f.matches.length) blocks.push({ kind: 'heading', text: `Names compared (${f.matches.length})` }, { kind: 'about', text: 'These people are on the list with the same or a similar name.' },
    { kind: 'table', head: ['Name', 'Date of birth', 'Place', 'Work', 'Listed since', 'Why it came up'], share: [0.24, 0.15, 0.2, 0.15, 0.12, 0.14], rows: f.matches.map(({ record: r, why }) => [personWords(r), r.dob ? `${usDay(r.dob)}${r.dobFrom ? ' (from the OIG list)' : ''}` : 'Not listed', placeWords(r), r.work || 'Not listed', r.since ? usDay(r.since) : 'Not listed', why]) });
  if (d) blocks.push({ kind: 'heading', text: 'Decision' }, { kind: 'words', blocks: plainBlocks(d.note) }, { kind: 'about', text: `${RESULT[d.result]}. ${d.by}, ${moment(d.at, zone)}` });
  return Buffer.from(await documentToPdf({
    title: 'Exclusion check record', agency: ctx.agency.name, letterhead: await letterheadOf(ctx.agency), about: f.person, footer: NOT_GOVERNMENT, blocks,
    facts: [['Person', f.person], ['Names searched', f.names.join('; ')], ['List', LIST_TITLE[f.source]], [f.source === 'medical' ? 'Month of the list' : 'Date of the list', listDateWords(f.source, f.version.sourceDate)],
      ['File', `${f.version.fileName} (${f.version.records.toLocaleString('en-US')} records)${f.ownFile ? ', loaded by the agency for this check' : ''}`], ['Result', d ? RESULT[d.result] : f.matches.length ? `Possible match (${f.matches.length}). HR must review it.` : 'No match'],
      ['Checked', `${moment(f.at, zone)}, ${f.by}`], ['File fingerprint', f.version.fingerprint]],
  }));
}

export interface ProofFile { title: string; mime: string; bytes: Buffer }
/** Everything that cleared a person in one PDF: a summary, the record of each list, and every page somebody added. */
export async function fullProof(ctx: Ctx, person: string, rows: Array<{ list: string; result: string; checked: string; by: string }>, files: ProofFile[], title = 'Exclusion checks: full proof'): Promise<Buffer> {
  const first = await documentToPdf({ title, agency: ctx.agency.name, letterhead: await letterheadOf(ctx.agency), about: person, facts: [['Person', person]], footer: 'Kept by SupportSync for the agency. The health plan makes its own credentialing decision.',
    blocks: [{ kind: 'table', head: ['Checked', 'Result', 'Date', 'By'], share: [0.4, 0.22, 0.18, 0.2], rows: rows.map((r) => [r.list, r.result, r.checked, r.by]) }] });
  const out = await PDFDocument.create(); out.setTitle(title); out.setLanguage('en-US');
  const add = async (bytes: Uint8Array) => { const from = await PDFDocument.load(bytes, { ignoreEncryption: true }); for (const p of await out.copyPages(from, from.getPageIndices())) out.addPage(p); };
  await add(first); for (const f of files) if (f.mime === 'application/pdf') await add(f.bytes); else await addImage(out, f.bytes);
  return Buffer.from(await saveTagged(out));
}
