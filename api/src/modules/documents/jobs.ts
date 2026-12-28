// Hourly housekeeping: signature requests that ran out of time, reminders to signers, and reminders
// to the owner of a document that is about to expire or has expired (IDs, releases, insurance cards).
import { hold } from '../../lib/job-notices.js';
import { moduleOpen } from '../platform-console/holdings.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { DEFAULT_SETTINGS, signatureSweep, type DocumentSettings } from './esign.js';
import { todayIn } from './files.js';
import { readNextScan } from './preview.js';
import { scanWaiting, sweepQuarantine } from './storage.js';
import { sweepUploads } from './uploads.js';
import { rehashVault } from './vault.js';
import { every, once, type Job } from '../../lib/jobs.js';
import { leaving } from '../../lib/leaving.js';

export async function expiryReminders(): Promise<number> {
  const agencies = await query<{ id: string; timezone: string; settings: { documents?: Partial<DocumentSettings> } }>(`select id, timezone, settings from agency where ${moduleOpen('id', 'documents')}`);
  let sent = 0;
  for (const agency of agencies) await inAgency(agency.id, async () => {
    const days = [...(agency.settings.documents?.expiry_notice_days ?? DEFAULT_SETTINGS.expiry_notice_days)].filter((d) => Number.isFinite(d) && d > 0).sort((a, b) => b - a);
    const today = todayIn(agency.timezone);
    const horizon = Math.max(0, ...days);
    const rows = await query<{ id: string; owner_id: string | null; created_by: string | null; expires_on: string; days_left: number }>(
      `select id, owner_id, created_by, expires_on, (expires_on - $2::date)::int as days_left from o_document where agency_id = $1 and deleted_at is null and expires_on is not null and expires_on <= $2::date + $3::int and superseded_by_id is null`, [agency.id, today, horizon]);
    for (const doc of rows) {
      const user = doc.owner_id ?? doc.created_by;
      if (!user) continue;
      const step = doc.days_left < 0 ? 'expired' : `within_${days.filter((d) => doc.days_left <= d).pop() ?? horizon}`;
      const kind = `${step}:${doc.expires_on}`;
      const fresh = await query(`insert into doc_reminder_log (document_id, kind, at) values ($1,$2,$3) on conflict do nothing returning 1`, [doc.id, kind, now()]);
      if (!fresh.length) continue;
      // The notice names no member and no document: the link opens it for people allowed to see it.
      const tell = (title: string, body: string | null, link: string) => query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'action',$3,$4,$5,$6)`, [agency.id, user, title, body, link, now()]);
      const title = doc.days_left < 0 ? 'A document on file has expired' : `A document on file expires in ${doc.days_left} day${doc.days_left === 1 ? '' : 's'}`; const body = 'Open it to see which one, and ask for a new copy if it is still needed.'; const link = `/documents?doc=${doc.id}`;
      if (!hold({ agencyId: agency.id, userId: user, kind: 'document-expiry', title, body, link, send: () => tell(title, body, link), sum: tell, words: (n) => `${n} documents on file are expiring or have expired` })) await tell(title, body, link);
      sent++;
    }
  });
  return sent;
}

let timer: Job | null = null;
let scans: Job | null = null;

export function startDocumentJobs(log: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void }) {
  const tick = async () => {
    try {
      const sweep = await signatureSweep();
      const reminders = await expiryReminders();
      await sweepUploads();
      // Imported here, not above: the consent forms build on this module.
      await (await import('../consents/renew.js')).renewSharingForms();
      await sweepQuarantine();
      const vault = await rehashVault();
      const versions = await (await import('./template-drafts.js')).startDueTemplates();
      if (versions || sweep.expired || sweep.reminded || reminders || vault.failed) log.info({ ...sweep, expiryReminders: reminders, integrityFailures: vault.failed, templateVersions: versions }, 'Document jobs ran');
    } catch (error) { log.warn({ err: String(error) }, 'Document jobs failed'); }
  };
  timer = every(tick, 60 * 60 * 1000);
  // Text recognition: one scan at a time, and the next only when that one is done.
  let reading = false;
  scans = every(() => {
    if (reading) return Promise.resolve();
    reading = true;
    // A server that leaves finishes the scan in hand; the next server takes the others.
    return (async () => { try { while (!leaving() && await readNextScan()); while (!leaving() && (await scanWaiting()).checked); } catch (error) { log.warn({ err: String(error) }, 'Text recognition failed'); } finally { reading = false; } })();
  }, 30_000);
  once(tick, 20_000);
}
export function stopDocumentJobs() { if (timer) timer.stop(); if (scans) scans.stop(); timer = null; scans = null; }
