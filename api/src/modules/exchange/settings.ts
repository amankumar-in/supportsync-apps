// The agency's own choices for plan data files: who must approve, how sure a match must be, and how
// its dropdown values line up with the statewide codes. Defaults come from schemas/crosswalks.json.
import { dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { audit } from '../../platform/audit.js';
import crosswalks from './schemas/crosswalks.json' with { type: 'json' };

export interface StaffEntry { type?: '1' | '2'; phone?: string }
export interface ExchangeSettings {
  /** The person who approves an outgoing file must not be the person who prepared it. */
  requireSecondApprover: boolean;
  /** A possible match scoring at least this much goes to a person to decide. */
  reviewScore: number;
  /** New plan assignments create a task for this person (otherwise the person who applies the file). */
  taskAssigneeId: string | null;
  /** Stands in when that person is away or a file is late. */
  backupId: string | null;
  /** Business days after the expected day before a missing file from the plan becomes a task. */
  inboundGraceDays: number;
  /** Days before its due date that a task asks for a return file. */
  reminderDays: number;
  /** The largest file taken in, in MB. */
  maxFileMb: number;
  /** Per staff member: clinical (1) or non-clinical (2) for the outreach tracker, and a work phone for the return file. */
  staff: Record<string, StaffEntry>;
  /** Which Community Support each program delivers: program id to the CS return file column. */
  csServiceByProgram: Record<string, string>;
  /** Per plan: repeat the last referral status when nothing changed in the period. DHCS does not say; off until the plan asks for it. */
  repeatReferralStatus: Record<string, boolean>;
  /** Per plan: days until it confirms a sent file. Missing until the plan says. */
  ackDays: Record<string, number>;
  crosswalks: typeof crosswalks;
}

export const defaultSettings = (): ExchangeSettings => ({ requireSecondApprover: true, reviewScore: 60, taskAssigneeId: null, backupId: null, inboundGraceDays: 2, reminderDays: 7, maxFileMb: 50, staff: {}, csServiceByProgram: {}, repeatReferralStatus: {}, ackDays: {}, crosswalks: structuredClone(crosswalks) });

export async function getSettings(agencyId: string): Promise<ExchangeSettings> {
  const [row] = await query<{ settings: Partial<ExchangeSettings> }>(`select settings from exchange_settings where agency_id = $1`, [agencyId]);
  const base = defaultSettings();
  const saved = row?.settings ?? {};
  return { ...base, ...saved, staff: saved.staff ?? {}, csServiceByProgram: saved.csServiceByProgram ?? {}, repeatReferralStatus: saved.repeatReferralStatus ?? {}, ackDays: saved.ackDays ?? {}, crosswalks: { ...base.crosswalks, ...(saved.crosswalks ?? {}) } };
}

export async function saveSettings(ctx: Ctx, patch: Partial<ExchangeSettings>): Promise<ExchangeSettings> {
  const next = { ...(await getSettings(ctx.agency.id)), ...patch };
  await query(
    `insert into exchange_settings (agency_id, settings, updated_at, updated_by) values ($1, $2, $3, $4)
     on conflict (agency_id) do update set settings = excluded.settings, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [ctx.agency.id, JSON.stringify(next), now(), ctx.user.id],
  );
  return next;
}

/** Adds a line to a file's history. */
export async function logEvent(ctx: Ctx, fileId: string | null, action: string, summary: string, detail: Record<string, unknown> = {}): Promise<void> {
  await query(`insert into exchange_event (agency_id, file_id, at, user_id, user_name, action, summary, detail) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.agency.id, fileId, now(), ctx.user.id, ctx.user.name, action, summary, JSON.stringify(detail)]);
  // The audit trail gets the step and the file, not the words: a row's history can name a member.
  if (fileId) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'exchange_file', recordId: fileId, summary: `Plan data file: ${action.replaceAll('_', ' ')}`, ip: ctx.ip, userAgent: ctx.userAgent });
}

export const todayIn = dayIn;
