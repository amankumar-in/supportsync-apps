// Self check-in at a site: a tablet at the front desk, or the member's own phone after scanning the QR code on the wall. The
// person gives their last name and date of birth. The screen never shows a name, a program or who else has an appointment.
// Precedent: Phreesia and athenaOne self check-in.
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { enterAgency, enterTagsBy } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { conflict, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { systemCtxFor } from '../workflow/store.js';
import { publicBaseUrl } from './access.js';
import { changeStatus } from './actions.js';
import { expandRows, loadRows } from './events.js';
import { ownPaperwork, type OwnPaperwork } from './kiosk-paperwork.js';
import { localDate, startOfDay } from './tz.js';
import { visitNeeds } from './visit-rules.js';

registerDdl(`create table if not exists check_in_point (
  id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, token text not null unique, name text not null, site_id uuid, active boolean not null default true,
  misses integer not null default 0, paused_until timestamptz, last_used_at timestamptz, created_by text, created_at timestamptz not null)`);

interface Point { id: string; agency_id: string; token: string; name: string; site_id: string | null; active: boolean; misses: number; paused_until: Date | null; last_used_at: Date | null }
async function pointOf(token: string): Promise<{ point: Point; agency: AgencyRow }> {
  const [point] = /^[A-Za-z0-9_-]{20,60}$/.test(token) ? await query<Point>(`select * from check_in_point where token = $1 and active`, [token]) : [];
  const [agency] = point ? await query<AgencyRow>(`select * from agency where id = $1`, [point.agency_id]) : [];
  if (!point || !agency || agency.status === 'suspended') throw notFound('Check-in page');
  enterAgency(agency.id);
  return { point, agency };
}

export async function checkInPage(token: string) {
  const { agency } = await pointOf(token);
  return { agency_id: agency.id, agency: { name: agency.name, phone: agency.phone, branding: agency.branding ?? {} } };
}

/** Marks the member's visits of today at this site as arrived. The same words come back for "no such person" and "no visit today". */
export async function checkInHere(token: string, input: { last_name: string; date_of_birth: string }, ip: string): Promise<{ found: boolean; time: string | null; early: boolean; paperwork: boolean; own?: OwnPaperwork }> {
  const { point, agency } = await pointOf(token);
  const at = now();
  if (point.paused_until && point.paused_until > at) throw conflict('Please see the front desk.');
  const none = async () => {
    // Guessing names and birth dates pauses the page.
    await query(`update check_in_point set misses = misses + 1, paused_until = case when misses + 1 >= 15 then $2::timestamptz else paused_until end where id = $1`, [point.id, new Date(at.getTime() + 10 * 60_000)]);
    return { found: false, time: null, early: false, paperwork: false };
  };
  const members = await query<{ id: string }>(`select id from o_member where agency_id = $1 and deleted_at is null and lower(last_name) = lower($2) and date_of_birth = $3::date`, [agency.id, input.last_name.trim(), input.date_of_birth]);
  if (members.length !== 1) return none();
  // The member checks in for their own visit. The page answers with a time and nothing else.
  enterTagsBy('own link');
  const memberId = members[0]!.id; const tz = agency.timezone;
  const from = startOfDay(localDate(at, tz), tz); const to = new Date(from.getTime() + 26 * 3_600_000);
  const rows = await loadRows(agency.id, from, to, { memberIds: [memberId], where: `t.kind = 'appointment'` });
  const { instances } = await expandRows(agency.id, rows, from, to, tz);
  const visits = instances.filter((i) => localDate(i.start, tz) === localDate(at, tz) && i.end > at && ['scheduled', 'confirmed', 'checked_in'].includes(i.row.status) && !['telehealth', 'phone', 'member_home'].includes(String(i.row.location_type ?? ''))
    && (!point.site_id || !i.row.site_id || i.row.site_id === point.site_id)).sort((a, b) => a.start.getTime() - b.start.getTime());
  if (!visits.length) return none();
  const ctx = { ...systemCtxFor(agency), ip } as Ctx;
  const next = visits[0]!;
  // Two visits back to back are one arrival.
  for (const v of visits) if (v.row.status !== 'checked_in' && v.start.getTime() - next.start.getTime() <= 3 * 3_600_000) await changeStatus(ctx, v.row.id, 'check_in', { occurrence: v.exception ? null : v.key, note: `Self check-in at ${point.name}` });
  await query(`update check_in_point set misses = 0, paused_until = null, last_used_at = $2 where id = $1`, [point.id, at]);
  const needs = await visitNeeds(ctx, next.row, memberId);
  const paperwork = needs.some((n) => !n.done);
  const own = paperwork ? await ownPaperwork(ctx, memberId, needs) : undefined;
  return { found: true, time: new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(next.start), early: next.start.getTime() - at.getTime() > 60 * 60_000, paperwork, ...(own ? { own } : {}) };
}

const link = (p: { token: string }) => `${publicBaseUrl()}/check-in/${p.token}`;
defineAction({
  name: 'list_check_in_points', title: 'List self check-in pages', effect: 'read', permission: ['setup.customize'], description: 'Lists the self check-in pages for tablets and QR codes, by site.', input: z.object({}),
  run: async (ctx) => ({ points: (await query<Point & { site_name: string | null }>(`select p.*, s.name as site_name from check_in_point p left join o_site s on s.id = p.site_id where p.agency_id = $1 order by p.created_at`, [ctx.agency.id])).map((p) => ({ id: p.id, name: p.name, site_id: p.site_id, site_name: p.site_name, active: p.active, last_used_at: p.last_used_at, url: link(p) })) }),
});
defineAction({
  name: 'save_check_in_point', title: 'Save self check-in page', effect: 'change', permission: ['setup.customize'], description: 'Makes a self check-in page for a tablet or a QR code at a site, renames it, switches it on or off, or gives it a new address.',
  input: z.object({
    id: z.uuid().optional().describe('The page to change. Left out: a new one.'), name: z.string({ error: 'Name is required.' }).trim().min(1, 'Name is required.').max(80).describe('For staff, for example Front desk tablet.'),
    site_id: z.uuid().nullable().optional().describe('The site. Left out: every site.'), active: z.boolean().default(true).describe('Whether the page works.'), new_address: z.boolean().default(false).describe('True replaces the address; the old one and its printed QR code stop working.'),
  }),
  run: async (ctx, i) => {
    const token = randomBytes(20).toString('base64url');
    const [p] = i.id
      ? await query<Point>(`update check_in_point set name = $3, site_id = $4, active = $5, token = case when $6 then $7 else token end, misses = 0, paused_until = null where agency_id = $1 and id = $2 returning *`, [ctx.agency.id, i.id, i.name, i.site_id ?? null, i.active, i.new_address, token])
      : await query<Point>(`insert into check_in_point (agency_id, token, name, site_id, active, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7) returning *`, [ctx.agency.id, token, i.name, i.site_id ?? null, i.active, ctx.user.id, now()]);
    if (!p) throw notFound('Check-in page');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `${i.id ? 'Changed' : 'Added'} self check-in page "${p.name}"${i.new_address ? ' (new address)' : ''}${p.active ? '' : ' (off)'}`, ip: ctx.ip });
    return { point: { id: p.id, name: p.name, active: p.active, url: link(p) } };
  },
});
