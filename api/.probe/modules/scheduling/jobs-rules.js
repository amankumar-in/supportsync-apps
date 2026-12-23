/**
 * The reminders that apply to one entry. Its own list wins; otherwise staff get the calendar's
 * defaults and the member gets the appointment type's (or the agency's) reminders.
 */
export function resolveReminders(row, calendar, typeReminders, agencyMemberReminders) {
    const withMember = row.kind === 'appointment' && Boolean(row.member_id);
    const audienceOf = (r) => r.audience ?? (r.channel === 'in_app' ? 'staff' : r.channel === 'sms' ? 'member' : withMember ? 'member' : 'staff');
    let list;
    if (row.reminders?.length || row.use_default_reminders === false)
        list = row.reminders ?? [];
    else {
        const staff = (row.all_day ? calendar?.default_all_day_reminders : calendar?.default_reminders) ?? [];
        const member = withMember ? (typeReminders?.length ? typeReminders : agencyMemberReminders) : [];
        list = [...staff.map((r) => ({ ...r, audience: r.audience ?? 'staff' })), ...member.map((r) => ({ ...r, audience: r.audience ?? 'member' }))];
    }
    const out = [];
    for (const r of list) {
        const audience = audienceOf(r);
        if (audience === 'member' && (!withMember || r.channel === 'in_app'))
            continue;
        if (audience === 'staff' && r.channel === 'sms')
            continue;
        if (!out.some((x) => x.minutes === r.minutes && x.channel === r.channel && x.audience === audience))
            out.push({ minutes: r.minutes, channel: r.channel, audience });
    }
    return out;
}
