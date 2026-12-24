// The request packet for a plan's form or portal (ELIG-180): a sheet of request details and the files a person chose, in one zip with the names the files will be uploaded under.
// The sheet states only what is on record as verified; anything else reads "Not verified" for the person to check. Precedent: athenaOne's authorization packet.
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { getRecord } from '../../platform/engine.js';
import { getDocument, logAccess } from '../documents/files.js';
import { readBlob } from '../documents/storage.js';
import { buildZip, uniqueNames } from '../documents/zip.js';
import { textToPdf } from '../documents/pdf.js';
import { letterheadOf } from '../setup/brand.js';
import { assertExport } from '../../platform/record-rights.js';
import { refusePaper } from '../clinical/trainees.js';
import { audit } from '../../platform/audit.js';

const us = (d: unknown) => { const s = d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? '').slice(0, 10); return s ? `${s.slice(5, 7)}/${s.slice(8, 10)}/${s.slice(0, 4)}` : ''; };
const plain = (v: unknown) => String(v ?? '').replace(/[\r\n#*|]+/g, ' ').trim();

export async function requestPacket(ctx: Ctx, authorizationId: string, documentIds: string[], reason?: string): Promise<{ name: string; zip: Buffer }> {
  if (!ctx.can('authorization.edit') || !ctx.can('document.view')) throw forbidden('Your role cannot prepare a request for a plan.');
  refusePaper(ctx); assertExport(ctx, 'authorization');
  const a = await getRecord(ctx, 'authorization', authorizationId); const member = await getRecord(ctx, 'member', String(a.member_id)); const payer = await getRecord(ctx, 'payer', String(a.payer_id), { audit: false });
  const docs = [];
  for (const id of documentIds) { const d = await getDocument(ctx, id); if (String((d as { member_id?: unknown }).member_id ?? '') !== String(member.id)) throw badRequest('Choose only documents of this member.'); docs.push(d); }
  if (docs.some((d) => d.sensitive) && !reason?.trim()) throw badRequest('Some of these documents are sensitive. Enter why they are going to the plan.');
  const [cover] = await query<{ number: string | null; on: string | null }>(`select member_number_text as number, to_char(last_verified_on, 'YYYY-MM-DD') as "on" from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and coalesce(status, 'active') = 'active' order by coalesce(rank, 1) limit 1`, [ctx.agency.id, member.id, payer.id]);
  const [from] = await query<{ name: string; npi: string | null }>(`select legal_name as name, npi from o_billing_provider where agency_id = $1 and deleted_at is null order by coalesce(is_default, false) desc, created_at limit 1`, [ctx.agency.id]);
  const line = (label: string, value: string) => `- ${label}: ${value || 'Not recorded'}`;
  const body = [`# Request details for ${plain(payer.name)}`, `Authorization ${plain(a.number)}`, '',
    '## Member', line('Name', plain(member._name ?? `${member.last_name}, ${member.first_name}`)), line('Date of birth', us(member.date_of_birth)),
    line('Member ID with the plan', cover?.number ? (cover.on ? `${plain(cover.number)} (coverage verified ${us(cover.on)})` : `Not verified: ${plain(cover.number)}`) : ''),
    '', '## Agency', line('Name', plain(from?.name ?? ctx.agency.name)), line('NPI', plain(from?.npi)), line('Asked by', plain(ctx.user.name)),
    '', '## Request', line('Service code', plain(a.service_code)), line('Units asked for', plain(a.units_requested)), line('From', us(a.start_date)), line('To', us(a.end_date)),
    '', '## Files in this packet', ...(docs.length ? docs.map((d) => `- ${plain(d.name)}`) : ['- No attachments were chosen'])].join('\n');
  const sheet = Buffer.from(await textToPdf({ title: 'Request details', agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency), body }));
  const names = uniqueNames(['Request details.pdf', ...docs.map((d) => d.name)]);
  const entries: Array<{ name: string; data: Buffer }> = [{ name: names[0]!, data: sheet }];
  for (const [i, d] of docs.entries()) { entries.push({ name: names[i + 1]!, data: await readBlob(ctx.agency.id, d.sha256) }); await logAccess(ctx, d, 'download', 'Added to an authorization request packet', reason?.trim()); }
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'authorization', recordId: authorizationId, recordLabel: String(a.number ?? ''), reason: reason?.trim(), ip: ctx.ip, userAgent: ctx.userAgent });
  return { name: `Request ${plain(a.number)}.zip`, zip: buildZip(entries, now()) };
}
