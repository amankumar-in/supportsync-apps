// A second step after a member's password, where an agency turns it on (PORT-027): a texted code, and, where the agency
// allows it, this device remembered for some days. Both are off by default and neither is offered during a safety hold,
// because the phone may be in the wrong hands. A passkey needs no second step. Precedent: MyChart's two-step sign-in.
// The step itself is Better Auth's two-factor sign-in; this decides who is asked and remembers devices for the agency's days.
import { queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { needsProof, textNow, textCodeFor } from './recovery.js';

export const REMEMBER_COOKIE = 'ss_remember';

interface Row { second_step: boolean | null; remember_days: number | null; hold: boolean | null }

/** What this person's agencies ask for. A safety hold anywhere turns both off. */
export async function secondStepRules(userId: string): Promise<{ on: boolean; days: number }> {
  if (!(await needsProof(userId))) return { on: false, days: 0 };
  const rows = await queryAs<Row>('member-website', `select (a.settings->'portal'->>'second_step')::boolean as second_step, (a.settings->'portal'->>'remember_days')::int as remember_days, m.safety_hold as hold
     from portal_account pa join agency a on a.id = pa.agency_id left join o_member m on m.agency_id = pa.agency_id and m.id = pa.member_id
    where pa.user_id = $1 and pa.status = 'active'`, [userId]);
  const asking = rows.filter((r) => r.second_step);
  if (!asking.length || rows.some((r) => r.hold)) return { on: false, days: 0 };
  return { on: true, days: Math.min(...asking.map((r) => r.remember_days ?? 0)) };
}

/** Whether this sign-in takes the second step. A person no text may reach is not locked out: they keep the password alone. */
export async function takesSecondStep(userId: string, remembered: { value: string | null; changedAt: Date | null }): Promise<{ take: boolean; days: number }> {
  const { on, days } = await secondStepRules(userId);
  if (!on) return { take: false, days: 0 };
  const [owner, until, issued] = (remembered.value ?? '').split('|');
  const at = now().getTime();
  // A shorter setting and a new password both end what was remembered before.
  if (owner === userId && days > 0 && Number(until) > at && Number(until) <= at + days * 86_400_000 && Number(issued) > (remembered.changedAt?.getTime() ?? 0)) return { take: false, days };
  return { take: await textCodeFor(userId, { dry: true }), days };
}

export const rememberValue = (userId: string, days: number) => `${userId}|${now().getTime() + days * 86_400_000}|${now().getTime()}`;

/** Sends the code Better Auth made. Staff use an authenticator app and are never texted. */
export async function sendSecondStepCode(userId: string, code: string): Promise<void> {
  if ((await secondStepRules(userId)).on) await textNow(userId, code);
}
