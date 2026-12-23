// Which kinds of outside calendar an agency allows, and for which roles. Kept in agency.settings.outside_calendars.
// Everything is allowed until an administrator decides otherwise; entries leave with no details either way.
export const OUTSIDE_PROVIDERS = ['google', 'microsoft', 'caldav', 'ics'];
export function outsideRules(agency) {
    const saved = (agency.settings?.outside_calendars ?? {});
    return Object.fromEntries(OUTSIDE_PROVIDERS.map((p) => [p, { on: saved[p]?.on !== false, roles: Array.isArray(saved[p]?.roles) ? saved[p].roles : [] }]));
}
/** An empty role list means every role. */
export function providerAllowed(agency, roleKey, provider) {
    const rule = outsideRules(agency)[provider];
    return Boolean(rule?.on) && (!rule.roles.length || rule.roles.includes(roleKey));
}
