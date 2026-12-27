// The version of the API, what changed in it and how long an old version keeps working. The reference and the page under Admin show the same words. A change of what an
// answer holds is written here in the commit that makes it.
export const API_VERSION = 'v1';
export const PUBLISHED = '2026-12-24';
export interface Change { date: string; version: string; kind: 'added' | 'changed' | 'deprecated' | 'removed'; what: string }
export const CHANGES: Change[] = [
  { date: '2026-12-24', version: 'v1', kind: 'added', what: 'First version: records, search, changes since a time, deleted records, load and extract jobs, events and webhooks.' },
  { date: '2026-12-26', version: 'v1', kind: 'added', what: 'A claim has payer_decision: denied, partly_paid or not_paid, worked out from the posted remittance lines. Empty for every other claim.' },
];
export const VERSIONS: Array<{ version: string; from: string; ends: string | null }> = [{ version: 'v1', from: PUBLISHED, ends: null }];
export const NOTICE_MONTHS = 12;
export const POLICY = [
  'New fields, record types, events and optional inputs can be added to a version at any time. Ignore what you do not know.',
  'A field is removed or changes its meaning only in a new version, which has its own address.',
  `A version that ends is announced at least ${NOTICE_MONTHS} months ahead: in the changelog, to the agency’s administrators, and in the Deprecation and Sunset headers of every answer.`,
];

// ---------- Limits, as they are published and enforced ----------
export const LIMITS = { keyMinute: 300, agencyMinute: 1200, page: 200, loadRows: 10_000, loadsWaiting: 5, extractsWaiting: 1, callDays: 30, eventDays: 30 } as const;
