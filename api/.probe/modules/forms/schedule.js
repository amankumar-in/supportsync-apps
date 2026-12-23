// Forms that come round at set months from the start of a case: which time points are done, due or missed, for one member and across all.
// Whether a point is done is read from the completed forms; nothing is ticked. Precedent: REDCap's longitudinal grid.
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { assertCan } from '../../lib/context.js';
import { getRecord, listRecords } from '../../platform/engine.js';
import { addMonths } from '../clinical/rules.js';
import { rulesOf } from './rules.js';
const EARLY = 30;
const LATE = 14;
export function pointStates(start, points, done, today) {
    const sorted = [...points].sort((a, b) => a.months - b.months);
    const used = new Set();
    return sorted.map((p, i) => {
        const due = addMonths(start, p.months);
        const next = sorted[i + 1];
        // A copy counts for a point from a month before it until the next point's month begins.
        const until = next ? addDays(addMonths(start, next.months), -EARLY) : '9999-12-31';
        const hit = done.find((d) => !used.has(d.id) && d.day >= addDays(due, -EARLY) && d.day < (until > due ? until : addDays(due, 1)));
        if (hit)
            used.add(hit.id);
        const state = hit ? 'done' : today > addDays(due, LATE) ? 'missed' : today >= addDays(due, -LATE) ? 'due' : 'upcoming';
        return { label: p.label, due, state, responseId: hit?.id ?? null };
    });
}
/** Only cases this person may see are listed. */
export async function scheduleGrid(ctx, formId, options = {}) {
    assertCan(ctx, 'form_response.view');
    const form = await getRecord(ctx, 'form_definition', formId);
    const points = rulesOf(form).schedule?.points ?? [];
    const today = agencyToday(ctx);
    if (!points.length)
        return { today, points, rows: [] };
    const filters = [
        ...(options.memberId ? [{ field: 'member_id', op: 'eq', value: options.memberId }] : [{ field: 'stage', op: 'ne', value: 'closed' }]),
        ...(options.programId ?? form.program_id ? [{ field: 'program_id', op: 'eq', value: options.programId ?? form.program_id }] : []),
    ];
    const cases = (await listRecords(ctx, 'episode', { filters, pageSize: 500 })).records;
    const members = cases.map((c) => String(c.member_id));
    const done = members.length ? await query(`select id, member_id, coalesce(administered_on, agency_day($1, completed_at))::text as day from o_form_response where agency_id = $1 and form_id = $2 and member_id = any($3::uuid[]) and deleted_at is null and status <> 'draft' ${ctx.can('phi.sensitive') ? '' : 'and coalesce(sensitive, false) = false'} order by day`, [ctx.agency.id, formId, members]) : [];
    const starts = members.length ? await query(`select id, coalesce(enrolled_on, agency_day($1, created_at))::text as start from o_episode where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, cases.map((c) => c.id)]) : [];
    return { today, points: [...points].sort((a, b) => a.months - b.months), rows: cases.map((c) => ({
            episodeId: c.id, memberId: String(c.member_id), member: String(c._labels?.member_id ?? ''),
            points: pointStates(String(starts.find((s) => s.id === c.id)?.start ?? today).slice(0, 10), points, done.filter((d) => d.member_id === c.member_id), today),
        })) };
}
/** Assessment time points that are due or missed, for the one due list. */
export async function duePoints(ctx, options) {
    const forms = await query(`select id, name from o_form_definition where agency_id = $1 and deleted_at is null and status = 'published' and category = 'assessment' and jsonb_array_length(coalesce(rules->'schedule'->'points', '[]'::jsonb)) > 0`, [ctx.agency.id]);
    const out = [];
    for (const form of forms) {
        const grid = await scheduleGrid(ctx, form.id);
        for (const row of grid.rows)
            for (const p of row.points) {
                if (p.state !== 'due' && p.state !== 'missed')
                    continue;
                const [e] = await query(`select e.number, e.care_manager_id, m.first_name, m.last_name from o_episode e join o_member m on m.id = e.member_id where e.agency_id = $1 and e.id = $2`, [ctx.agency.id, row.episodeId]);
                if (!e || (options.mine && e.care_manager_id !== ctx.user.id))
                    continue;
                out.push({ episode_id: row.episodeId, episode_number: e.number, member_id: row.memberId, first_name: e.first_name, last_name: e.last_name, care_manager_id: e.care_manager_id, due_date: p.due, kind: 'time_point', form_id: form.id, why: `${form.name}: ${p.label}`, response_id: null, overdue: p.due < grid.today });
            }
    }
    return out;
}
