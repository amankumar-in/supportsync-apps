// One made-up member of the demonstration agency with member website access, for showing the website. Runs with the other
// demonstration scripts at every start and does nothing once the sign-in exists. The sign-in is made by the app's own
// steps: an in-person invitation, finished at the running server as the member would finish it on a phone.
// The password is worked out from the server's secret, so it stands nowhere in the repository; it is written to the
// server's log once, when the sign-in is made.
import { createHmac } from 'node:crypto';
import { query } from '../db/client.js';
import { ensureDemoMemberData } from './demo-member-data.js';

export const DEMO_MEMBER = { first_name: 'Rosa', last_name: 'Delgado', email: 'rosa.delgado@example.test' };

export async function ensureDemoMember(slug: string): Promise<void> {
  const [agency] = await query<{ id: string }>(`select id from agency where slug = $1`, [slug]);
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!agency || !secret) return;
  const password = createHmac('sha256', secret).update('demo-member-sign-in').digest('base64url').slice(0, 18);
  const made = await query<{ member_id: string }>(`select member_id from portal_account where agency_id = $1 and status = 'active' and member_id in (select id from o_member where agency_id = $1 and email = $2)`, [agency.id, DEMO_MEMBER.email]);
  if (made[0]) return ensureDemoMemberData(agency.id, made[0].member_id, { email: DEMO_MEMBER.email, password });

  await import('../objects/index.js');
  await import('../objects/clinical.js');
  await import('../platform/sensitive.js');
  const { createRecord } = await import('../platform/engine.js');
  const { systemCtx } = await import('../modules/workflow/store.js');
  const { createInvite } = await import('../modules/portal/service.js');

  const [manager] = await query<{ id: string; name: string; email: string }>(`select u.id, u.name, u.email from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id
     where m.agency_id = $1 and r.key = 'care_manager' order by u.email = 'care_manager@demo.supportsync.test' desc, m.created_at limit 1`, [agency.id]);
  if (!manager) return;
  const system = await systemCtx(agency.id);
  // The care manager is the one who checked who the member is and started the set-up.
  const ctx = { ...system, user: manager };

  let [member] = await query<{ id: string }>(`select id from o_member where agency_id = $1 and email = $2 and deleted_at is null limit 1`, [agency.id, DEMO_MEMBER.email]);
  member ??= await createRecord(ctx, 'member', {
    ...DEMO_MEMBER, date_of_birth: '1968-03-14', sex_at_birth: 'female', street: '214 West Orange Street', city: 'Santa Maria', state: 'CA', zip: '93458', county: 'santa_barbara',
    phone: '8055550147', spoken_language: 'english', written_language: 'english', ok_voicemail: true, care_manager_id: manager.id, status: 'active',
  }, { system: true }) as { id: string };

  const invite = await createInvite(ctx, member!.id, { kind: 'assisted', identity_method: 'known_to_staff' });
  const server = `http://127.0.0.1:${process.env.PORT ?? 4310}`;
  const answer = await fetch(`${server}/api/portal/invite/${invite.path.split('/').pop()!.split('?')[0]}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: DEMO_MEMBER.email, password, accept_terms: true }),
  });
  if (!answer.ok) { console.log(`Demo member sign-in was not made: ${answer.status} ${(await answer.text()).slice(0, 300)}`); return; }
  console.log(`Demo member sign-in made: ${DEMO_MEMBER.email} with password ${password}`);

  // Signed in once as the member: that the sign-in works, and the question about contact details is answered.
  const origin = (process.env.WEB_ORIGINS ?? '').split(',')[0]!.trim();
  const signed = await fetch(`${server}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ email: DEMO_MEMBER.email, password }) });
  const cookie = signed.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const me = await fetch(`${server}/api/portal/me`, { headers: { cookie, origin } });
  const who = await me.json() as { confirm_contact?: boolean; acting?: { name?: string } | null };
  console.log(`Demo member sign-in checked: sign-in ${signed.status}, website ${me.status} for ${who.acting?.name ?? 'nobody'}`);
  if (who.confirm_contact) await fetch(`${server}/api/portal/contact-confirmed`, { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: '{}' });
  await ensureDemoMemberData(agency.id, member!.id, { email: DEMO_MEMBER.email, password });
}
