// Which kinds of outside calendar an agency allows, and for which roles. Kept in agency.settings.outside_calendars.
// Everything is allowed until an administrator decides otherwise; entries leave with no details either way.
export const OUTSIDE_PROVIDERS = ['google', 'microsoft', 'caldav', 'ics'] as const;
export type OutsideProvider = (typeof OUTSIDE_PROVIDERS)[number];
export interface OutsideRule { on: boolean; roles: string[] }

export function outsideRules(agency: { settings: Record<string, unknown> }): Record<OutsideProvider, OutsideRule> {
  const saved = (agency.settings?.outside_calendars ?? {}) as Partial<Record<OutsideProvider, Partial<OutsideRule>>>;
  return Object.fromEntries(OUTSIDE_PROVIDERS.map((p) => [p, { on: saved[p]?.on !== false, roles: Array.isArray(saved[p]?.roles) ? saved[p]!.roles! : [] }])) as Record<OutsideProvider, OutsideRule>;
}
/** An empty role list means every role. */
export function providerAllowed(agency: { settings: Record<string, unknown> }, roleKey: string, provider: OutsideProvider): boolean {
  const rule = outsideRules(agency)[provider];
  return Boolean(rule?.on) && (!rule.roles.length || rule.roles.includes(roleKey));
}
