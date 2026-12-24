// Approves an outside auditor for programs of an agency, as the privacy officer does it (modules/compliance/auditors.ts), so that their sign-in opens something.
import { query } from '../src/db/client.js';

export const approveAuditor = (agencyId: string, userId: string, programs: string[] = []) => query(
  `insert into auditor_access (agency_id, user_id, organization, purpose, program_ids, from_on, to_on, starts_on, ends_on, approved_by, approved_by_name, approved_at)
   values ($1, $2, 'ZZTEST County', 'Review', $3, '2020-01-01', '2099-01-01', '2020-01-01', '2099-01-01', 'zz', 'ZZTEST Officer', now())`, [agencyId, userId, programs]);
