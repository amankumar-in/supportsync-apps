// Proof that a stored file is what was stored: check any document or a signed request, and re-check finished copies a few
// at a time. A mismatch is recorded as a security event that names the document number only.
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { moduleOpen } from '../platform-console/holdings.js';
import { getDocument, listVersions, logAccess } from './files.js';
import { blobPath, sha256Of } from './storage.js';

const matches = (agencyId: string, sha256: string) => readFile(blobPath(agencyId, sha256)).then((data) => sha256Of(data) === sha256, () => false);

/** Records a mismatch once per content, names only document numbers, and tells administrators. */
export async function recordMismatch(agencyId: string, sha256: string, by?: { id: string; name: string }): Promise<void> {
  const first = await query(`update doc_blob set mismatch_at = $3 where agency_id = $1 and sha256 = $2 and mismatch_at is null returning 1`, [agencyId, sha256, now()]);
  if (!first.length) return;
  const docs = await query<{ id: string; number: string }>(`select distinct d.id, d.number from o_document d left join doc_version v on v.document_id = d.id where d.agency_id = $1 and (d.sha256 = $2 or v.sha256 = $2)`, [agencyId, sha256]);
  for (const doc of docs) await audit({ agencyId, userId: by?.id ?? null, userName: by?.name ?? 'SupportSync', action: 'security_event', object: 'document', recordId: doc.id, recordLabel: doc.number, summary: `The stored file of ${doc.number} no longer matches its hash. Stop and investigate.` });
  const admins = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'setup.customize' = any(r.permissions)`, [agencyId]);
  const { notifyUsers } = await import('../scheduling/notify.js');
  await notifyUsers(agencyId, admins.map((a) => a.user_id), { kind: 'action', title: `${docs[0]?.number ?? 'A stored file'} failed its integrity check`, link: '/admin/documents?tab=reports' });
}

export async function verifyDocument(ctx: Ctx, id: string) {
  const doc = await getDocument(ctx, id, { deleted: true });
  const versions = [];
  for (const v of await listVersions(ctx, id)) {
    const ok = await matches(ctx.agency.id, v.sha256);
    if (!ok) await recordMismatch(ctx.agency.id, v.sha256, ctx.user);
    versions.push({ version: v.version, sha256: v.sha256, ok });
  }
  await logAccess(ctx, doc, 'view', 'Checked the stored files against their hashes');
  const [request] = ctx.can('signature_request.view') ? await query<{ id: string; number: string }>(`select id, number from o_signature_request where agency_id = $1 and signed_document_id = $2 and deleted_at is null limit 1`, [ctx.agency.id, id]) : [];
  let signatures: unknown = null;
  if (request) { const { verifyRequest } = await import('./esign.js'); signatures = await verifyRequest(ctx, request.id); }
  return { number: doc.number, ok: versions.every((v) => v.ok), versions, signature_request: request ?? null, signatures };
}

/** Re-checks the finished copies and blank forms not checked for longest. */
export async function rehashVault(limit = 40): Promise<{ checked: number; failed: number }> {
  const rows = await query<{ agency_id: string; sha256: string }>(
    `select b.agency_id, b.sha256 from doc_blob b
      where b.mismatch_at is null and ${moduleOpen('b.agency_id', 'documents')} and (b.verified_at is null or b.verified_at < $1)
        and exists (select 1 from o_document d where d.agency_id = b.agency_id and d.sha256 = b.sha256 and (d.locked or d.kind in ('signed', 'form_final', 'blank', 'record_copy')))
      order by b.verified_at nulls first limit $2`, [new Date(now().getTime() - 7 * 86400_000), limit]);
  let failed = 0;
  for (const row of rows) await inAgency(row.agency_id, async () => {
    if (await matches(row.agency_id, row.sha256)) await query(`update doc_blob set verified_at = $3 where agency_id = $1 and sha256 = $2`, [row.agency_id, row.sha256, now()]);
    else { failed++; await recordMismatch(row.agency_id, row.sha256); }
  });
  return { checked: rows.length, failed };
}

defineAction({ name: 'verify_document', title: 'Check a document against its hash', effect: 'read', permission: ['document.view'], description: 'Recomputes the hash of every version and, for a signed copy, checks the signing trail.', input: z.object({ document_id: z.string().uuid().describe('The document.') }), run: (ctx, i) => verifyDocument(ctx, i.document_id) });
