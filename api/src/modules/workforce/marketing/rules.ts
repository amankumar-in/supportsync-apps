// Marketing rules with no database: the fixed-rule post checker, the colour contrast check and the approval rules.
// The checker only ever points things out for a person. It never says a post is "compliant", and nothing here
// publishes anything: a named person approves each post and posts it themselves.
import { createHash } from 'node:crypto';

// ----- Audiences (exactly five; "prospective members" is not an audience and none can be built from member data) -----

export const AUDIENCES = ['job_candidates', 'referral_partners', 'plans_and_counties', 'funders_and_donors', 'community'] as const;
export type Audience = (typeof AUDIENCES)[number];
export const AUDIENCE_LABELS: Record<Audience, string> = {
  job_candidates: 'Job candidates', referral_partners: 'Referral partners', plans_and_counties: 'Health plans and counties', funders_and_donors: 'Funders and donors', community: 'The community',
};

// ----- Colour contrast (WCAG 2.1) -----

export function parseHex(value: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const hex = m[1]!.length === 3 ? m[1]!.split('').map((ch) => ch + ch).join('') : m[1]!;
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}
const channel = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export function luminance(hex: string): number | null {
  const rgb = parseHex(hex);
  return rgb ? 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]) : null;
}
/** Contrast ratio between two colours, 1 to 21, rounded to two decimals. Null when either is not a hex colour. */
export function contrastRatio(a: string, b: string): number | null {
  const la = luminance(a); const lb = luminance(b);
  if (la === null || lb === null) return null;
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}
export interface ContrastResult { pair: string; foreground: string; background: string; ratio: number | null; passes_text: boolean; passes_large_text: boolean }
/** WCAG 2.1 AA: 4.5 to 1 for ordinary text, 3 to 1 for large text (18 pt, or 14 pt bold). */
export function checkContrast(foreground: string, background: string, pair: string): ContrastResult {
  const ratio = contrastRatio(foreground, background);
  return { pair, foreground, background, ratio, passes_text: ratio !== null && ratio >= 4.5, passes_large_text: ratio !== null && ratio >= 3 };
}
export interface BrandColors { primary?: string | null; secondary?: string | null; text?: string | null; background?: string | null }
/** The colour pairs the post image layouts use: text on the background, and light text on each brand colour. */
export function brandContrast(colors: BrandColors): ContrastResult[] {
  const out: ContrastResult[] = [];
  const background = colors.background || '#ffffff';
  const text = colors.text || '#1f1f1f';
  out.push(checkContrast(text, background, 'Text on the background'));
  if (colors.primary) { out.push(checkContrast('#ffffff', colors.primary, 'White text on the main colour')); out.push(checkContrast(colors.primary, background, 'Main colour as text on the background')); }
  if (colors.secondary) out.push(checkContrast('#ffffff', colors.secondary, 'White text on the second colour'));
  return out;
}

// ----- Identifier scan -----

export interface ScanHit { kind: string; excerpt: string }
const mask = (s: string) => (s.length <= 4 ? '••••' : `${s.slice(0, 2)}•••${s.slice(-1)}`);
/**
 * Looks for patterns that identify a person the agency serves: a Social Security number, a Medi-Cal ID, a Medicare ID,
 * a date of birth. It deliberately does not look names up in member records: marketing tools never read member data.
 */
export function scanIdentifiers(text: string): ScanHit[] {
  const hits: ScanHit[] = [];
  const add = (kind: string, re: RegExp) => { for (const m of text.matchAll(re)) hits.push({ kind, excerpt: mask(m[0]) }); };
  add('Social Security number', /\b\d{3}-\d{2}-\d{4}\b/g);
  add('Medi-Cal ID', /\b9\d{7}[A-Z]\b/g);
  add('Medicare ID', /\b[1-9][AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d[AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d[AC-HJKMNP-RT-Y]{2}\d{2}\b/g);
  add('Date of birth', /\b(?:d\.?o\.?b\.?|date of birth|born(?: on)?|birth ?date)\s*[:\-]?\s*(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|[A-Z][a-z]+ \d{1,2},? \d{4})/gi);
  add('Record number', /\b(?:member|client|patient|case|medical record|mrn)\s*(?:id|number|no\.?|#)\s*[:#]?\s*[A-Z0-9-]{4,}\b/gi);
  return hits;
}

// ----- The post checker -----

export type FindingClass = 'block' | 'counsel' | 'advise';
export interface Finding { key: string; rule: string; class: FindingClass; title: string; detail: string; excerpt?: string | null; resolved?: { outcome: 'cleared' | 'change_required'; note: string; by: string; by_name: string; at: string } | null }

/** Version of the fixed rules below. Stored with every check so an old result can be read against the rules that made it. */
export const CHECKER_VERSION = '2026-12-20.1';

interface PatternRule { key: string; class: FindingClass; title: string; detail: string; source: string; patterns: RegExp[] }
/**
 * Fixed pattern rules. They are data: each has a source so the agency can see where it comes from.
 * Sources are the product requirements (docs/requirements/18, WORK-284..290) and research digest 04 (marketing rules).
 * Whether any wording is lawful is for the agency and its counsel; a rule only stops or routes a draft.
 */
export const PATTERN_RULES: PatternRule[] = [
  { key: 'switch_provider', class: 'block', title: 'Asks people to change provider', source: 'WORK-287',
    detail: 'A post cannot address people assigned to another provider or urge anyone to change provider. Rewrite it as information about the agency.',
    patterns: [/\bswitch(?:ing)? (?:to us|providers?|your (?:provider|care manager|plan|doctor)|from your)\b/i, /\bchange your (?:provider|care manager|ecm provider|doctor)\b/i, /\bleave your (?:current )?(?:provider|care manager)\b/i, /\b(?:assigned to|enrolled with|already with) (?:another|a different) (?:provider|agency)\b/i, /\bunhappy with your (?:current )?(?:provider|care manager)\b/i] },
  { key: 'outcome_claim', class: 'counsel', title: 'Promises a health result', source: 'WORK-287',
    detail: 'A claim or guarantee about health results needs a decision by counsel or the Agency Admin before this post can go for approval.',
    patterns: [/\bguarantee[ds]?\b/i, /\bcures?\b/i, /\bproven to\b/i, /\bwill (?:improve|fix|heal|lower|reduce) your\b/i, /\b100 ?% (?:success|effective)\b/i, /\bbest (?:care|provider|agency) in\b/i] },
  { key: 'endorsement', class: 'counsel', title: 'May imply a plan or county endorses the agency', source: 'WORK-286',
    detail: 'Naming a health plan or county in a way that suggests it endorses the agency needs a decision by counsel or the Agency Admin.',
    patterns: [/\b(?:endorsed|approved|recommended|certified|chosen|trusted|preferred) by (?:the )?(?:[A-Z][\w-]*\s){0,3}(?:health plan|plan|county|medi-cal|dhcs|cencal|state)\b/i, /\bofficial (?:partner|provider) of\b/i, /\b(?:cencal|medi-cal|the county|dhcs)(?: health)? (?:recommends|endorses|approves|trusts)\b/i, /\bpreferred provider\b/i] },
  { key: 'eligibility', class: 'counsel', title: 'Tells the reader they qualify', source: 'WORK-280',
    detail: 'A post cannot tell a reader they are eligible for a benefit. Describe the service and where to ask instead, or record counsel’s decision.',
    patterns: [/\byou (?:qualify|are eligible|may be entitled|are entitled|already qualify)\b/i, /\byou(?:'|’)re eligible\b/i, /\bfree (?:for|to) (?:all )?medi-cal members\b/i] },
  { key: 'paid_ad', class: 'advise', title: 'Reads like paid advertising', source: 'WORK-314',
    detail: 'The product does not create, fund or report on paid advertising. This text is for the agency’s own unpaid posts only.',
    patterns: [/\b(?:sponsored|boosted) post\b/i, /\bad (?:budget|spend|campaign|targeting)\b/i, /\bpromo code\b/i] },
];
const INDUCEMENT = [/\bgift ?cards?\b/i, /\bgiveaways?\b/i, /\braffles?\b/i, /\bprize(?:s)?\b/i, /\bfree (?:gift|ipad|phone|groceries|gas card|meal|lunch|dinner)s?\b/i, /\bcash (?:reward|bonus|incentive)\b/i, /\breferral (?:bonus|reward|fee)\b/i, /\b(?:win|earn) (?:a|an|\$)\s?\w+/i, /\$\s?\d+ (?:for|when you) (?:signing|enroll|join|refer|attend)/i];

export interface FactLike { statement: string; expires_on?: string | null; status?: string | null }
export interface ConsentLike { status?: string | null; kind?: string | null; scope?: string[] | null; expires_on?: string | null; signed_on?: string | null; authorization_document?: string | null; revoked_on?: string | null }
export interface PostLike {
  body: string; title?: string | null; audience?: string | null; channels?: string[] | null; image_name?: string | null; image_alt?: string | null;
  is_client_story?: boolean | null; shows_real_person?: boolean | null; uses_partner_logo?: boolean | null; logo_permission_on_file?: boolean | null;
}

const excerptOf = (text: string, index: number, length: number) => text.slice(Math.max(0, index - 30), Math.min(text.length, index + length + 30)).replace(/\s+/g, ' ').trim();

/** Why a consent cannot be relied on for a post today, or null when it can. */
export function consentProblem(consent: ConsentLike | null | undefined, channels: string[] | null | undefined, today: string): string | null {
  if (!consent) return 'No signed authorization is linked.';
  if (consent.status === 'revoked' || consent.revoked_on) return 'The authorization was revoked.';
  if (consent.status !== 'signed' || !consent.signed_on) return 'The authorization is not signed yet.';
  if (!consent.authorization_document?.trim()) return 'The signed authorization is not on file.';
  if (consent.expires_on && consent.expires_on.slice(0, 10) < today) return 'The authorization has expired.';
  const scope = consent.scope ?? [];
  const outside = (channels ?? []).filter((ch) => !scope.includes(ch));
  if (!scope.length) return 'The authorization does not say where the story or photo may be used.';
  if (outside.length) return `The authorization does not cover: ${outside.join(', ')}.`;
  return null;
}

/** Numbers in the text that could be a public claim: counts, percentages and money. Phone numbers, years, dates and times are left out. */
export function claimNumbers(text: string): string[] {
  const cleaned = text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}\s?(?:am|pm)?\b/gi, ' ').replace(/\b\d{1,2}\s?(?:am|pm)\b/gi, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? \d{1,2}(?:st|nd|rd|th)?\b/gi, ' ')
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
    .replace(/\b\d{5}(?:-\d{4})?\b/g, ' ');
  const found = cleaned.match(/\$?\d[\d,]*(?:\.\d+)?\s?%?/g) ?? [];
  return [...new Set(found.map((n) => n.replace(/[\s,]/g, '')).filter((n) => n.replace(/[^\d]/g, '').length > 0 && Number(n.replace(/[^\d.]/g, '')) >= 2))];
}

export interface CheckContext { facts: FactLike[]; consent: ConsentLike | null; today: string }

/** Runs every fixed rule over a draft. Findings a person already resolved keep their resolution when the same finding comes back. */
export function checkPost(post: PostLike, context: CheckContext, previous: Finding[] = []): Finding[] {
  const text = `${post.title ?? ''}\n${post.body ?? ''}\n${post.image_alt ?? ''}`;
  const findings: Finding[] = [];
  const add = (f: Omit<Finding, 'resolved'>) => { if (!findings.some((x) => x.key === f.key)) findings.push(f); };

  const ids = scanIdentifiers(text);
  if (ids.length) add({ key: 'identifier', rule: 'identifier', class: 'block', title: 'May contain information that identifies a person', detail: `Found: ${[...new Set(ids.map((h) => h.kind))].join(', ')}. Remove it. Marketing text never carries anything that identifies a person the agency serves.`, excerpt: ids[0]!.excerpt });

  if (post.is_client_story) {
    const problem = consentProblem(context.consent, post.channels, context.today);
    if (problem) add({ key: 'story_consent', rule: 'story_consent', class: 'block', title: 'Client story without a usable authorization', detail: `${problem} A client story is never published without a signed authorization on file that covers where it will appear.` });
  } else if (post.shows_real_person) {
    const problem = consentProblem(context.consent, post.channels, context.today);
    if (problem) add({ key: 'person_consent', rule: 'person_consent', class: 'block', title: 'Shows a real person without a usable consent', detail: `${problem} A photo or description of a real person needs a recorded consent before the post can be approved.` });
  }
  if (post.uses_partner_logo && !post.logo_permission_on_file) add({ key: 'partner_logo', rule: 'partner_logo', class: 'block', title: 'Uses a plan or county logo without permission on file', detail: 'Record the written permission for the logo, or remove it.' });

  const inducement = INDUCEMENT.map((re) => re.exec(text)).find(Boolean);
  if (inducement) {
    const strict = post.audience === 'community' || !post.audience;
    add({ key: 'inducement', rule: 'inducement', class: strict ? 'block' : 'counsel', title: 'Offers something of value', excerpt: excerptOf(text, inducement.index, inducement[0].length),
      detail: strict ? 'Gift cards, giveaways, raffles and similar offers cannot appear in a post the community may read. Remove the offer.' : 'Anything of value offered for enrolling, signing up, attending or referring needs a decision by counsel or the Agency Admin.' });
  }
  for (const rule of PATTERN_RULES) {
    const hit = rule.patterns.map((re) => re.exec(text)).find(Boolean);
    if (hit) add({ key: rule.key, rule: rule.key, class: rule.class, title: rule.title, detail: rule.detail, excerpt: excerptOf(text, hit.index, hit[0].length) });
  }

  const usable = context.facts.filter((f) => (f.status ?? 'approved') === 'approved' && (!f.expires_on || f.expires_on.slice(0, 10) >= context.today));
  const factText = usable.map((f) => f.statement.replace(/[\s,]/g, '')).join('\n');
  const unmatched = claimNumbers(`${post.title ?? ''}\n${post.body ?? ''}`).filter((n) => !factText.includes(n));
  if (unmatched.length) add({ key: 'numbers', rule: 'numbers', class: 'advise', title: 'Numbers that match no approved public fact', detail: `Check ${unmatched.slice(0, 6).join(', ')} against the agency’s approved public facts before this is posted.` });
  if (post.image_name && !post.image_alt?.trim()) add({ key: 'alt_text', rule: 'alt_text', class: 'advise', title: 'Image has no description', detail: 'Add a short description of the image for people who use a screen reader.' });

  return findings.map((f) => {
    const before = previous.find((p) => p.key === f.key && p.class === f.class && (p.excerpt ?? null) === (f.excerpt ?? null));
    return { ...f, resolved: f.class === 'counsel' ? before?.resolved ?? null : null };
  });
}

export const NO_FINDINGS_TEXT = 'No automatic findings. You are still responsible for this post.';
export const openBlocks = (findings: Finding[]) => findings.filter((f) => f.class === 'block' || (f.class === 'counsel' && f.resolved?.outcome === 'change_required'));
export const openCounsel = (findings: Finding[]) => findings.filter((f) => f.class === 'counsel' && !f.resolved);
export function checkSummary(findings: Finding[]): string {
  if (!findings.length) return NO_FINDINGS_TEXT;
  const n = (cls: FindingClass) => findings.filter((f) => f.class === cls).length;
  const parts = [n('block') && `${n('block')} must be fixed`, n('counsel') && `${n('counsel')} need${n('counsel') === 1 ? 's' : ''} a counsel decision`, n('advise') && `${n('advise')} to consider`].filter(Boolean);
  return `${parts.join(', ')}. You are still responsible for this post.`;
}

// ----- Approval -----

export const POST_STATUSES = ['draft', 'needs_changes', 'counsel_review', 'pending_approval', 'approved', 'published', 'withdrawn'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

/** Fingerprint of exactly what was approved: the text, the image and where it will be posted. */
export function contentHash(post: { title?: string | null; body: string; image_name?: string | null; image_alt?: string | null; asset_id?: string | null; channels?: string[] | null; language?: string | null }): string {
  const parts = [post.title ?? '', post.body ?? '', post.image_name ?? '', post.image_alt ?? '', post.asset_id ?? '', [...(post.channels ?? [])].sort().join(','), post.language ?? ''];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** Fields whose change clears an approval. Moving the time within the same day does not. */
export const APPROVAL_FIELDS = ['title', 'body', 'image_name', 'image_alt', 'asset_id', 'channels', 'language', 'audience', 'is_client_story', 'shows_real_person', 'consent_id', 'uses_partner_logo', 'logo_permission_on_file'];
export function editClearsApproval(existing: Record<string, unknown>, next: Record<string, unknown>): boolean {
  const norm = (v: unknown) => (v === false || v === '' || v === undefined || (Array.isArray(v) && !v.length) ? null : Array.isArray(v) ? [...v].sort() : v);
  const same = (a: unknown, b: unknown) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
  if (APPROVAL_FIELDS.some((k) => next[k] !== undefined && !same(next[k], existing[k]))) return true;
  if (next.scheduled_at !== undefined) {
    const before = existing.scheduled_at ? new Date(String(existing.scheduled_at)).toISOString().slice(0, 10) : null;
    const after = next.scheduled_at ? new Date(String(next.scheduled_at)).toISOString().slice(0, 10) : null;
    if (before !== after) return true;
  }
  return false;
}

export interface ApprovalInput {
  status: string; findings: Finding[]; checkedHash: string | null; currentHash: string; draftedBy: string | null; approverId: string; approverMayApprove: boolean; secondPersonApproval: boolean;
  consentNeeded: boolean; consentProblem: string | null; channels: string[]; body: string;
}
/** Every reason a post cannot be approved by this person now. An empty list means it can. */
export function approvalProblems(input: ApprovalInput): string[] {
  const problems: string[] = [];
  if (!input.approverMayApprove) problems.push('Your role does not allow you to approve posts.');
  if (!input.body.trim()) problems.push('The post has no text.');
  if (!input.channels.length) problems.push('Choose where the post will appear.');
  if (!['pending_approval', 'approved'].includes(input.status)) problems.push(input.status === 'counsel_review' ? 'This post is waiting for a counsel decision.' : 'This post has not been sent for approval.');
  if (!input.checkedHash || input.checkedHash !== input.currentHash) problems.push('The post changed since it was last checked. Run the check again.');
  const blocks = openBlocks(input.findings);
  if (blocks.length) problems.push(`${blocks.length} finding${blocks.length === 1 ? '' : 's'} must be fixed first: ${blocks.map((b) => b.title).join('; ')}.`);
  const counsel = openCounsel(input.findings);
  if (counsel.length) problems.push(`${counsel.length} finding${counsel.length === 1 ? ' needs' : 's need'} a recorded counsel decision.`);
  if (input.consentNeeded && input.consentProblem) problems.push(input.consentProblem);
  if (input.secondPersonApproval && input.draftedBy && input.draftedBy === input.approverId) problems.push('A second person must approve this post. The person who wrote it cannot approve it.');
  return problems;
}

/** Whether an approval is too old to post on (the limit is an agency setting; null means no limit). */
export function approvalIsStale(approvedAt: string | null | undefined, maxAgeDays: number | null, at: Date): boolean {
  if (!approvedAt || maxAgeDays === null) return false;
  return at.getTime() - new Date(approvedAt).getTime() > maxAgeDays * 86_400_000;
}

// ----- Settings -----

export interface MarketingSettings {
  /** The person who wrote a post cannot approve it. On by default; turning it off is logged. */
  secondPersonApproval: boolean;
  /** Days after which an approval must be confirmed again before posting. Research default, not confirmed by the agency. */
  approvalMaxAgeDays: number | null; approvalMaxAgeConfirmed: boolean;
}
export const DEFAULT_MARKETING_SETTINGS: MarketingSettings = { secondPersonApproval: true, approvalMaxAgeDays: 30, approvalMaxAgeConfirmed: false };
export const marketingSettings = (agencySettings: Record<string, unknown> | null | undefined): MarketingSettings => ({ ...DEFAULT_MARKETING_SETTINGS, ...((agencySettings?.marketingTools ?? {}) as Partial<MarketingSettings>) });
