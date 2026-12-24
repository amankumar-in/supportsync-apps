// The list of staff as an administrator uses it: exported as it was filtered, and everything that changed about one person's access, on one list.
// Precedent: "Download users" and a user's admin log in Google Admin.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { notFound } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { changeLines, type Changes } from '../../platform/readable.js';
import { approvedStaff, SENSITIVE_TAGS, TAG_KEYS, type SensitiveTag } from '../../platform/sensitive.js';

import { directory, toCsv } from './service.js';

/** Which sensitive tags each person may open, for whoever manages users. */
export async function tagsOfStaff(ctx: Ctx): Promise<Map<string, SensitiveTag[]>> {
  const today = agencyToday(ctx); const out = new Map<string, SensitiveTag[]>(); for (const tag of TAG_KEYS) for (const id of await approvedStaff(ctx.agency.id, [tag], today)) out.set(id, [...(out.get(id) ?? []), tag]); return out;
}

defineAction({
  name: 'export_staff_list', title: 'Export the list of staff', effect: 'read', permission: ['setup.users', 'data.export'], description: 'The staff list as a spreadsheet file (CSV): name, email, roles, team, site, programs, status, sensitive tags, two-step verification and last sign-in.',
  input: z.object({ user_ids: z.array(z.string().max(80)).max(5000).nullish().describe('Only these people, or leave out for everybody.') }),
  run: async (ctx, i) => {
    const { people } = await directory(ctx); const only = i.user_ids ? new Set(i.user_ids) : null; const list = people.filter((p) => !only || only.has(p.user_id)); const programs = new Map((await query<{ id: string; name: string }>(`select id, name from o_program where agency_id = $1`, [ctx.agency.id])).map((p) => [p.id, p.name]));
    const more = new Map((await query<{ user_id: string; two_factor: boolean; ends: string | null }>(`select m.user_id, coalesce(u.two_factor_enabled, false) as two_factor, m.access_ends_on::text as ends from membership m join "user" u on u.id = m.user_id where m.agency_id = $1`, [ctx.agency.id])).map((r) => [r.user_id, r]));
    const day = new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); const status: Record<string, string> = { invited: 'Invited', active: 'Active', deactivated: 'Inactive' };
    const csv = toCsv([['Name', 'Legal name', 'Email', 'Job title', 'Role', 'Additional roles', 'Team', 'Site', 'Programs', 'Supervisor', 'Access', 'Start date', 'Access ends', 'Sensitive tags', 'Authenticator app', 'Last sign-in'],
      ...list.map((p) => [p.name, p.legal_name ?? '', p.email, p.job_title ?? '', p.role_name, p.more_roles.join('; '), p.team_name ?? '', p.site_name ?? '', p.program_ids.map((id) => programs.get(id)).filter(Boolean).join('; '), p.supervisor_name ?? '', status[p.account_status] ?? p.account_status, p.start_date ? usDay(p.start_date) : '', more.get(p.user_id)?.ends ? usDay(more.get(p.user_id)!.ends!) : '',
        (p.tags ?? []).map((t) => SENSITIVE_TAGS[t]).join('; '), more.get(p.user_id)?.two_factor ? 'On' : 'Off', p.last_sign_in ? day.format(new Date(p.last_sign_in)) : ''])]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', summary: `Exported the staff list (${count(list.length, 'person', 'people')})`, rows: list.length, ip: ctx.ip, userAgent: ctx.userAgent });
    return { name: 'staff.csv', csv: `\uFEFF${csv}`, lines: list.length };
  },
});

defineAction({
  name: 'list_access_history', title: 'List changes to a person’s access', effect: 'read', permission: ['setup.users'], description: 'Every change to the access of one staff member, newest first: roles, team, limits, dates, sensitive tags, devices, passkeys and recovery, with who did it.',
  input: z.object({ user_id: z.string().min(1, 'Staff member is required.').max(80).describe('The staff member, from find_staff.'), limit: z.number().int().min(1).max(500).optional().describe('How many, 200 unless said.') }),
  run: async (ctx, i) => {
    if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2`, [ctx.agency.id, i.user_id])).length) throw notFound('Staff member');
    const rows = await query<{ id: string; at: Date; user_name: string | null; object: string; summary: string | null; reason: string | null; changes: Changes }>(`select id, at, user_name, object, summary, reason, changes from audit_log where agency_id = $1 and record_id = $2 and object in ('user', 'security') and action <> 'identity_check' order by at desc, id desc limit $3`, [ctx.agency.id, i.user_id, i.limit ?? 200]);
    const lines = await changeLines(ctx, rows.map((r) => ({ object: r.object, record_id: i.user_id, changes: r.changes })));
    const tags = await query<{ id: string; tag: SensitiveTag; approved: boolean; decided_at: Date; decided_by_name: string; ends_on: string | null; note: string | null }>(`select id, tag, approved, decided_at, decided_by_name, ends_on::text as ends_on, note from tag_approval where agency_id = $1 and user_id = $2 order by decided_at desc limit $3`, [ctx.agency.id, i.user_id, i.limit ?? 200]);
    return { entries: [...rows.map((r, n) => ({ id: `a${r.id}`, at: new Date(r.at).toISOString(), user_name: r.user_name, summary: r.summary, reason: r.reason, lines: lines[n]! })),
      ...tags.map((t) => ({ id: t.id, at: new Date(t.decided_at).toISOString(), user_name: t.decided_by_name, summary: `${t.approved ? 'Approved' : 'Refused'} access to the tag ${SENSITIVE_TAGS[t.tag] ?? t.tag}${t.ends_on ? ` through ${usDay(t.ends_on)}` : ''}`, reason: t.note, lines: [] }))].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, i.limit ?? 200) };
  },
});
