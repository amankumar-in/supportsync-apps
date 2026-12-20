// What the marketing screens do beyond plain records: the brand profile and its versions, checking a post,
// counsel decisions, approval by a named person, marking a post published by hand, and what happens when a
// consent is revoked. Nothing here reads member records and nothing here publishes anything.
import { createHash } from 'node:crypto';
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../../lib/errors.js';
import { audit } from '../../../platform/audit.js';
import { createRecord, getRecord, updateRecord } from '../../../platform/engine.js';
import type { RecordRow } from '../../../platform/types.js';
import { sys } from '../funding/objects.js';
import { todayIn } from '../funding/service.js';
import {
  approvalIsStale, approvalProblems, AUDIENCES, brandContrast, CHECKER_VERSION, checkPost, checkSummary, consentProblem, contentHash, marketingSettings, NO_FINDINGS_TEXT, openBlocks, openCounsel, scanIdentifiers,
  type BrandColors, type ConsentLike, type FactLike, type Finding, type MarketingSettings, type PostLike,
} from './rules.js';

export function assertMarketing(ctx: Ctx, permission?: string): void {
  if (ctx.role.key === 'trainee') throw forbidden('Marketing screens are not part of a trainee’s access.');
  if (!ctx.can('marketing_post.view')) throw forbidden('Your role does not include the marketing tools.');
  if (permission && !ctx.can(permission)) throw forbidden();
}
const today = (ctx: Ctx) => todayIn(ctx.agency.timezone);
const sysUpdate = (ctx: Ctx, object: string, id: string, patch: Record<string, unknown>, reason?: string) => updateRecord(ctx, object, id, sys(patch), { system: true, reason });
const log = (ctx: Ctx, object: string, record: { id: string; _name?: unknown }, action: string, summary: string, reason?: string) =>
  audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object, recordId: record.id, recordLabel: String(record._name ?? ''), summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
const stamp = (ctx: Ctx, history: unknown, entry: Record<string, unknown>) => [...(Array.isArray(history) ? history : []), { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, ...entry }];

// ----- Settings -----

export const settingsOf = (ctx: Ctx): MarketingSettings => marketingSettings(ctx.agency.settings);
export async function saveSettings(ctx: Ctx, patch: Partial<MarketingSettings>): Promise<MarketingSettings> {
  const before = settingsOf(ctx);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{marketingTools}', coalesce(settings->'marketingTools', '{}'::jsonb) || $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(patch), now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'marketing_settings', summary: patch.secondPersonApproval === false && before.secondPersonApproval ? 'Second-person approval of posts was turned off' : 'Marketing settings changed', changes: Object.fromEntries(Object.keys(patch).map((k) => [k, { from: (before as unknown as Record<string, unknown>)[k], to: (patch as Record<string, unknown>)[k] }])), ip: ctx.ip, userAgent: ctx.userAgent });
  return { ...before, ...patch };
}

// ----- Brand profile -----

export interface BrandProfile {
  public_name: string; short_description: string; short_description_es: string; es_machine_translated: boolean; boilerplate: string; boilerplate_es: string; services: string[]; counties: string[]; languages: string[];
  tone: string; words_to_use: string; words_to_avoid: string; colors: BrandColors; logo_asset_id: string | null; logo_note: string; audiences: string[]; goals: string[];
}
export const emptyBrand = (ctx: Ctx): BrandProfile => ({
  public_name: ctx.agency.name, short_description: '', short_description_es: '', es_machine_translated: false, boilerplate: '', boilerplate_es: '', services: [], counties: [], languages: [], tone: '', words_to_use: '', words_to_avoid: '',
  colors: { primary: ctx.agency.branding?.primaryColor ?? null, secondary: null, text: '#1f1f1f', background: '#ffffff' }, logo_asset_id: null, logo_note: '', audiences: [...AUDIENCES], goals: [],
});

async function latestBrandRow(agencyId: string) {
  const [row] = await query<{ version: number; profile: BrandProfile; note: string | null; saved_by_name: string | null; saved_at: string }>(`select version, profile, note, saved_by_name, saved_at from marketing_brand where agency_id = $1 order by version desc limit 1`, [agencyId]);
  return row ?? null;
}
export async function brandVersion(agencyId: string): Promise<number | null> { return (await latestBrandRow(agencyId))?.version ?? null; }

export async function getBrand(ctx: Ctx) {
  assertMarketing(ctx);
  const row = await latestBrandRow(ctx.agency.id);
  const profile = { ...emptyBrand(ctx), ...(row?.profile ?? {}) };
  const versions = await query(`select version, note, saved_by_name, saved_at from marketing_brand where agency_id = $1 order by version desc limit 50`, [ctx.agency.id]);
  return { profile, version: row?.version ?? 0, saved_at: row?.saved_at ?? null, saved_by_name: row?.saved_by_name ?? null, contrast: brandContrast(profile.colors), versions, audiences: AUDIENCES, can_edit: ctx.can('marketing.manage') };
}
export async function getBrandVersion(ctx: Ctx, version: number) {
  assertMarketing(ctx);
  const [row] = await query<{ version: number; profile: BrandProfile; note: string | null; saved_by_name: string | null; saved_at: string }>(`select version, profile, note, saved_by_name, saved_at from marketing_brand where agency_id = $1 and version = $2`, [ctx.agency.id, version]);
  if (!row) throw notFound('Brand profile version');
  return { ...row, contrast: brandContrast(row.profile.colors ?? {}) };
}
export async function saveBrand(ctx: Ctx, profile: BrandProfile, note?: string | null) {
  assertMarketing(ctx, 'marketing.manage');
  const text = [profile.public_name, profile.short_description, profile.short_description_es, profile.boilerplate, profile.boilerplate_es, profile.tone, profile.words_to_use, profile.words_to_avoid, profile.logo_note, ...profile.services, ...profile.goals].join('\n');
  const hits = scanIdentifiers(text);
  if (hits.length) throw badRequest(`The profile may contain information that identifies a person the agency serves (${[...new Set(hits.map((h) => h.kind))].join(', ')}). Remove it before saving.`);
  const unknown = profile.audiences.filter((a) => !(AUDIENCES as readonly string[]).includes(a));
  if (unknown.length) throw badRequest('Choose audiences from the list. Other audiences, including prospective members, are not offered.');
  const current = await latestBrandRow(ctx.agency.id);
  const version = (current?.version ?? 0) + 1;
  await query(`insert into marketing_brand (agency_id, version, profile, note, saved_by, saved_by_name, saved_at) values ($1,$2,$3,$4,$5,$6,$7)`, [ctx.agency.id, version, JSON.stringify(profile), note?.trim() || null, ctx.user.id, ctx.user.name, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'marketing_brand', summary: `Brand profile saved as version ${version}`, reason: note ?? undefined, ip: ctx.ip, userAgent: ctx.userAgent });
  return getBrand(ctx);
}

// ----- Checking a post -----

const asPostLike = (post: RecordRow): PostLike => ({
  body: String(post.body ?? ''), title: post.title as string | null, audience: post.audience as string | null, channels: (post.channels as string[] | null) ?? [], image_name: (post.image_name as string | null) ?? (post.asset_id ? 'library image' : null),
  image_alt: post.image_alt as string | null, is_client_story: post.is_client_story === true, shows_real_person: post.shows_real_person === true, uses_partner_logo: post.uses_partner_logo === true, logo_permission_on_file: post.logo_permission_on_file === true,
});
const hashOf = (post: RecordRow) => contentHash({ title: post.title as string | null, body: String(post.body ?? ''), image_name: post.image_name as string | null, image_alt: post.image_alt as string | null, asset_id: post.asset_id as string | null, channels: (post.channels as string[] | null) ?? [], language: post.language as string | null });

async function usableFacts(ctx: Ctx): Promise<FactLike[]> {
  return query<FactLike>(`select statement, expires_on, status from o_marketing_fact where agency_id = $1 and deleted_at is null and status = 'approved' and (expires_on is null or expires_on >= $2::date)`, [ctx.agency.id, today(ctx)]);
}
async function consentOf(ctx: Ctx, id: unknown): Promise<ConsentLike | null> {
  if (typeof id !== 'string' || !id) return null;
  const [row] = await query<ConsentLike>(`select status, kind, scope, expires_on, signed_on, authorization_document, revoked_on from o_marketing_consent where id = $1 and agency_id = $2 and deleted_at is null`, [id, ctx.agency.id]);
  return row ?? null;
}

export async function runCheck(ctx: Ctx, postId: string): Promise<{ post: RecordRow; findings: Finding[]; summary: string }> {
  assertMarketing(ctx);
  const post = await getRecord(ctx, 'marketing_post', postId);
  if (['published', 'withdrawn'].includes(String(post.status))) return { post, findings: (post.findings as Finding[] | null) ?? [], summary: checkSummary((post.findings as Finding[] | null) ?? []) };
  const findings = checkPost(asPostLike(post), { facts: await usableFacts(ctx), consent: await consentOf(ctx, post.consent_id), today: today(ctx) }, (post.findings as Finding[] | null) ?? []);
  const saved = await sysUpdate(ctx, 'marketing_post', postId, { findings, checked_at: now().toISOString(), checked_hash: hashOf(post), checker_version: CHECKER_VERSION });
  return { post: saved, findings, summary: checkSummary(findings) };
}

/** Checks any text without saving it (used while writing). */
export async function checkText(ctx: Ctx, input: PostLike & { consent_id?: string | null }) {
  assertMarketing(ctx);
  const findings = checkPost(input, { facts: await usableFacts(ctx), consent: await consentOf(ctx, input.consent_id), today: today(ctx) });
  return { findings, summary: checkSummary(findings), version: CHECKER_VERSION, no_findings_text: NO_FINDINGS_TEXT };
}

export async function submitPost(ctx: Ctx, postId: string) {
  assertMarketing(ctx, 'marketing.manage');
  const before = await getRecord(ctx, 'marketing_post', postId);
  if (!['draft', 'needs_changes'].includes(String(before.status))) throw badRequest('Only a draft can be sent for approval.');
  if (!String(before.body ?? '').trim()) throw badRequest('Write the post text first.');
  if (!((before.channels as string[] | null) ?? []).length) throw badRequest('Choose where the post will appear.');
  const { post, findings } = await runCheck(ctx, postId);
  const blocks = openBlocks(findings);
  if (blocks.length) throw badRequest(`This post cannot go for approval yet. Fix: ${blocks.map((b) => b.title).join('; ')}.`);
  const status = openCounsel(findings).length ? 'counsel_review' : 'pending_approval';
  const saved = await sysUpdate(ctx, 'marketing_post', postId, { status, submitted_by: ctx.user.id, submitted_at: now().toISOString(), changes_requested: null, brand_version: await brandVersion(ctx.agency.id), history: stamp(ctx, post.history, { action: status === 'counsel_review' ? 'sent_for_counsel_review' : 'sent_for_approval' }) });
  const approvers = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'marketing.approve' = any(r.permissions)`, [ctx.agency.id]);
  for (const a of approvers) {
    if (a.user_id === ctx.user.id) continue;
    await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'action',$3,$4,$5,$6)`, [ctx.agency.id, a.user_id, status === 'counsel_review' ? 'A post needs a counsel decision' : 'A post is waiting for your approval', String(saved.title ?? ''), `/marketing/posts/${postId}`, now()]);
  }
  return saved;
}

/** The Agency Admin (or whoever holds the approve permission) records counsel's outcome on a "counsel" finding. */
export async function decideFinding(ctx: Ctx, postId: string, key: string, input: { outcome: 'cleared' | 'change_required'; note: string }) {
  assertMarketing(ctx, 'marketing.approve');
  const post = await getRecord(ctx, 'marketing_post', postId);
  if (['published', 'withdrawn'].includes(String(post.status))) throw badRequest('This post is kept as it was.');
  if (!input.note.trim()) throw badRequest('Write who decided and why.');
  const findings = ((post.findings as Finding[] | null) ?? []).map((f) => ({ ...f }));
  const finding = findings.find((f) => f.key === key);
  if (!finding) throw notFound('Finding');
  if (finding.class !== 'counsel') throw badRequest('Only findings that need a counsel decision are decided here. Others are fixed by changing the post.');
  finding.resolved = { outcome: input.outcome, note: input.note.trim(), by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString() };
  const patch: Record<string, unknown> = { findings, history: stamp(ctx, post.history, { action: 'counsel_decision', finding: finding.title, outcome: input.outcome, note: input.note.trim() }) };
  if (input.outcome === 'change_required') { patch.status = 'needs_changes'; patch.changes_requested = `${finding.title}: ${input.note.trim()}`.slice(0, 500); }
  else if (post.status === 'counsel_review' && !openCounsel(findings).length && !openBlocks(findings).length) patch.status = 'pending_approval';
  const saved = await sysUpdate(ctx, 'marketing_post', postId, patch, input.note);
  await log(ctx, 'marketing_post', saved, 'counsel_decision', `Counsel decision recorded on “${finding.title}”: ${input.outcome === 'cleared' ? 'may be used' : 'must change'}`, input.note);
  return saved;
}

async function approvalState(ctx: Ctx, post: RecordRow) {
  const consent = await consentOf(ctx, post.consent_id);
  const needsConsent = post.is_client_story === true || post.shows_real_person === true;
  const settings = settingsOf(ctx);
  const problems = approvalProblems({
    status: String(post.status), findings: (post.findings as Finding[] | null) ?? [], checkedHash: (post.checked_hash as string | null) ?? null, currentHash: hashOf(post), draftedBy: (post.drafted_by as string | null) ?? (post.created_by as string | null) ?? null,
    approverId: ctx.user.id, approverMayApprove: ctx.can('marketing.approve'), secondPersonApproval: settings.secondPersonApproval, consentNeeded: needsConsent, consentProblem: needsConsent ? consentProblem(consent, (post.channels as string[] | null) ?? [], today(ctx)) : null,
    channels: (post.channels as string[] | null) ?? [], body: String(post.body ?? ''),
  });
  return { consent, needsConsent, settings, problems };
}

export async function approvePost(ctx: Ctx, postId: string, confirm: boolean) {
  assertMarketing(ctx, 'marketing.approve');
  if (!confirm) throw badRequest('Confirm that you have read the post and are responsible for it.');
  const post = await getRecord(ctx, 'marketing_post', postId);
  const { problems } = await approvalState(ctx, post);
  if (problems.length) throw badRequest(problems.join(' '));
  const hash = hashOf(post);
  const saved = await sysUpdate(ctx, 'marketing_post', postId, { status: 'approved', approved_by: ctx.user.id, approved_at: now().toISOString(), approval_hash: hash, history: stamp(ctx, post.history, { action: post.status === 'approved' ? 'approval_confirmed_again' : 'approved', hash }) });
  await log(ctx, 'marketing_post', saved, 'approve', `Post approved (content fingerprint ${hash.slice(0, 12)})`);
  if (post.drafted_by && post.drafted_by !== ctx.user.id) await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'info',$3,$4,$5,$6)`, [ctx.agency.id, post.drafted_by, 'Your post was approved', String(saved.title ?? ''), `/marketing/posts/${postId}`, now()]);
  return saved;
}

export async function requestChanges(ctx: Ctx, postId: string, note: string) {
  assertMarketing(ctx, 'marketing.approve');
  const post = await getRecord(ctx, 'marketing_post', postId);
  if (!['pending_approval', 'counsel_review', 'approved'].includes(String(post.status))) throw badRequest('This post is not waiting for approval.');
  if (!note.trim()) throw badRequest('Say what needs to change.');
  const saved = await sysUpdate(ctx, 'marketing_post', postId, { status: 'needs_changes', changes_requested: note.trim().slice(0, 500), approved_by: null, approved_at: null, approval_hash: null, history: stamp(ctx, post.history, { action: 'changes_requested', note: note.trim() }) }, note);
  if (post.drafted_by && post.drafted_by !== ctx.user.id) await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'action',$3,$4,$5,$6)`, [ctx.agency.id, post.drafted_by, 'A post needs changes', String(saved.title ?? ''), `/marketing/posts/${postId}`, now()]);
  return saved;
}

/** Manual publishing: a person posted it themselves and records the link. The product never posts anything. */
export async function markPublished(ctx: Ctx, postId: string, input: { link: string; published_at?: string | null }) {
  assertMarketing(ctx, 'marketing.manage');
  const post = await getRecord(ctx, 'marketing_post', postId);
  if (post.status !== 'approved') throw badRequest('Only an approved post can be marked published.');
  if (post.approval_hash !== hashOf(post)) throw badRequest('The post changed after it was approved. It needs approval again.');
  const settings = settingsOf(ctx);
  if (approvalIsStale(post.approved_at as string | null, settings.approvalMaxAgeDays, now())) throw badRequest(`This approval is more than ${settings.approvalMaxAgeDays} days old. Ask the approver to confirm it again before posting.`);
  if (post.is_client_story === true || post.shows_real_person === true) {
    const problem = consentProblem(await consentOf(ctx, post.consent_id), (post.channels as string[] | null) ?? [], today(ctx));
    if (problem) throw badRequest(`This post cannot be published. ${problem}`);
  }
  let link: URL;
  try { link = new URL(input.link); } catch { throw badRequest('Paste the full link to the post, starting with https://'); }
  if (!['http:', 'https:'].includes(link.protocol)) throw badRequest('Paste the full link to the post, starting with https://');
  const at = input.published_at ?? now().toISOString();
  const saved = await sysUpdate(ctx, 'marketing_post', postId, { status: 'published', published_at: at, published_by: ctx.user.id, published_link: link.toString(), publish_note: 'Published manually. Approved content; link provided by user.', history: stamp(ctx, post.history, { action: 'published_manually', link: link.toString() }) });
  await log(ctx, 'marketing_post', saved, 'publish', 'Post marked as published manually');
  return saved;
}

async function takeDownTask(ctx: Ctx, post: RecordRow, why: string): Promise<void> {
  const key = `marketing_takedown:${post.id}`;
  const open = await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled') limit 1`, [ctx.agency.id, key]);
  if (open.length) return;
  await createRecord(ctx, 'task', {
    subject: `Take down post: ${String(post.title ?? '')}`.slice(0, 250), type: 'to_do', status: 'open', priority: 'urgent', due_date: today(ctx), assignee_id: (post.published_by as string | null) ?? (post.drafted_by as string | null) ?? ctx.user.id,
    labels: ['Marketing'], description: `${why}\nRemove the post where it was published${post.published_link ? `: ${String(post.published_link)}` : ''}, then mark this task done.`, source: 'Marketing', source_key: key,
  }, { system: true });
}

export async function withdrawPost(ctx: Ctx, postId: string, reason: string) {
  assertMarketing(ctx, 'marketing.manage');
  const post = await getRecord(ctx, 'marketing_post', postId);
  if (post.status === 'withdrawn') return post;
  if (!reason.trim()) throw badRequest('Write why the post is withdrawn.');
  const wasPublished = post.status === 'published';
  const saved = await sysUpdate(ctx, 'marketing_post', postId, { status: 'withdrawn', withdrawn_at: now().toISOString(), withdrawn_reason: reason.trim().slice(0, 500), history: stamp(ctx, post.history, { action: 'withdrawn', reason: reason.trim(), was: post.status }) }, reason);
  if (wasPublished) await takeDownTask(ctx, saved, 'This post was withdrawn after it was published.');
  await log(ctx, 'marketing_post', saved, 'withdraw', wasPublished ? 'Published post withdrawn; a take-down task was created' : 'Post withdrawn', reason);
  return saved;
}

export async function copyPost(ctx: Ctx, postId: string) {
  assertMarketing(ctx, 'marketing.manage');
  const post = await getRecord(ctx, 'marketing_post', postId);
  const keep = ['body', 'audience', 'channels', 'language', 'content_type', 'campaign_id', 'asset_id', 'image_name', 'image_alt', 'is_client_story', 'shows_real_person', 'consent_id', 'uses_partner_logo', 'logo_permission_on_file'];
  return createRecord(ctx, 'marketing_post', { title: `${String(post.title ?? 'Post')} (copy)`.slice(0, 160), ...Object.fromEntries(keep.map((k) => [k, post[k] ?? null])) });
}

// ----- Library items and facts: approval by a named person -----

export async function decideItem(ctx: Ctx, object: 'marketing_asset' | 'marketing_fact', id: string, status: 'approved' | 'retired' | 'draft') {
  assertMarketing(ctx, status === 'approved' ? 'marketing.approve' : 'marketing.manage');
  const record = await getRecord(ctx, object, id);
  if (status === 'approved') {
    if (object === 'marketing_asset') {
      if (record.kind === 'image' && record.right_to_use_confirmed !== true) throw badRequest('Confirm the right to use this image first.');
      if (record.kind === 'image' && !String(record.alt_text ?? '').trim()) throw badRequest('Add a description of the image first.');
      if (record.shows_real_person === true) {
        const problem = consentProblem(await consentOf(ctx, record.consent_id), null, today(ctx));
        if (problem && !problem.startsWith('The authorization does not cover')) throw badRequest(`A photo of a real person needs a recorded consent. ${problem}`);
      }
    } else {
      if (record.expires_on && String(record.expires_on).slice(0, 10) < today(ctx)) throw badRequest('This fact is past its date. Update the date and the source first.');
    }
  }
  return sysUpdate(ctx, object, id, { status, approved_by: status === 'approved' ? ctx.user.id : null, approved_on: status === 'approved' ? today(ctx) : null });
}

// ----- Consents -----

/** Everything that used a consent, and what was done about each when the consent ended. */
export async function revokeConsent(ctx: Ctx, consentId: string, reason: string) {
  assertMarketing(ctx, 'marketing.manage');
  const consent = await getRecord(ctx, 'marketing_consent', consentId);
  if (consent.status === 'revoked') throw badRequest('This consent is already revoked.');
  // No reason is required: a person may withdraw consent without saying why.
  const saved = await sysUpdate(ctx, 'marketing_consent', consentId, { status: 'revoked', revoked_on: today(ctx), revoked_reason: reason.trim().slice(0, 300) || null, revoked_by: ctx.user.id });
  const posts = await query<RecordRow>(`select * from o_marketing_post where agency_id = $1 and consent_id = $2 and deleted_at is null`, [ctx.agency.id, consentId]);
  const affected: Array<{ id: string; title: string; was: string; action: string }> = [];
  for (const post of posts) {
    const was = String(post.status);
    if (was === 'published') { await takeDownTask(ctx, post, 'The consent this post relied on was revoked.'); affected.push({ id: post.id, title: String(post.title ?? ''), was, action: 'A take-down task was created.' }); }
    else if (['approved', 'pending_approval', 'counsel_review'].includes(was)) {
      await sysUpdate(ctx, 'marketing_post', post.id, { status: 'needs_changes', changes_requested: 'The consent this post relied on was revoked.', approved_by: null, approved_at: null, approval_hash: null, history: stamp(ctx, post.history, { action: 'held_consent_revoked' }) });
      affected.push({ id: post.id, title: String(post.title ?? ''), was, action: 'Held: approval removed.' });
    } else affected.push({ id: post.id, title: String(post.title ?? ''), was, action: 'No action needed; it cannot be approved with this consent.' });
  }
  const assets = await query<{ id: string; name: string; status: string }>(`select id, name, status from o_marketing_asset where agency_id = $1 and consent_id = $2 and deleted_at is null`, [ctx.agency.id, consentId]);
  for (const asset of assets) if (asset.status !== 'retired') await sysUpdate(ctx, 'marketing_asset', asset.id, { status: 'retired', approved_by: null, approved_on: null });
  await log(ctx, 'marketing_consent', saved, 'revoke', `Consent revoked; ${posts.length} post${posts.length === 1 ? '' : 's'} and ${assets.length} library item${assets.length === 1 ? '' : 's'} affected`);
  return { consent: saved, posts: affected, assets: assets.map((a) => ({ id: a.id, name: a.name, action: 'Retired from the library.' })) };
}

export async function consentUses(ctx: Ctx, consentId: string) {
  assertMarketing(ctx);
  const consent = await getRecord(ctx, 'marketing_consent', consentId);
  const posts = await query(`select id, number, title, status, published_link, scheduled_at from o_marketing_post where agency_id = $1 and consent_id = $2 and deleted_at is null order by created_at desc`, [ctx.agency.id, consentId]);
  const assets = await query(`select id, name, status from o_marketing_asset where agency_id = $1 and consent_id = $2 and deleted_at is null order by name`, [ctx.agency.id, consentId]);
  return { posts, assets, problem: consentProblem(consent as unknown as ConsentLike, null, today(ctx))?.replace(/^The authorization does not cover.*$/, '') || null };
}

// ----- Reading -----

export async function postDetail(ctx: Ctx, postId: string) {
  assertMarketing(ctx);
  const post = await getRecord(ctx, 'marketing_post', postId);
  const state = await approvalState(ctx, post);
  const findings = (post.findings as Finding[] | null) ?? [];
  const stale = post.status !== 'published' && post.status !== 'withdrawn' && post.checked_hash !== hashOf(post);
  let asset: Record<string, unknown> | null = null;
  if (post.asset_id) asset = (await query<Record<string, unknown>>(`select id, name, kind, alt_text, file_id, file_name, status, shows_real_person from o_marketing_asset where id = $1 and agency_id = $2 and deleted_at is null`, [post.asset_id, ctx.agency.id]))[0] ?? null;
  const consentRow = post.consent_id ? (await query(`select id, number, kind, request_reference, status, scope, signed_on, expires_on from o_marketing_consent where id = $1 and agency_id = $2`, [post.consent_id, ctx.agency.id]))[0] ?? null : null;
  return {
    post, findings, check_summary: post.checked_at ? checkSummary(findings) : null, check_is_stale: stale, no_findings_text: NO_FINDINGS_TEXT,
    approval: { problems: state.problems, second_person: state.settings.secondPersonApproval, max_age_days: state.settings.approvalMaxAgeDays, max_age_confirmed: state.settings.approvalMaxAgeConfirmed, is_stale: post.status === 'approved' && approvalIsStale(post.approved_at as string | null, state.settings.approvalMaxAgeDays, now()), responsibility: 'You are responsible for this post.' },
    consent: consentRow, consent_needed: state.needsConsent, consent_problem: state.needsConsent ? consentProblem(state.consent, (post.channels as string[] | null) ?? [], today(ctx)) : null,
    asset, timezone: ctx.agency.timezone,
    can: { edit: ctx.can('marketing.manage') && ctx.can('marketing_post.edit'), approve: ctx.can('marketing.approve') },
  };
}

export async function overview(ctx: Ctx) {
  assertMarketing(ctx);
  const t = today(ctx);
  const [byStatus, waiting, counsel, facts, consents, upcoming, brand] = await Promise.all([
    query<{ status: string; n: number }>(`select status, count(*)::int as n from o_marketing_post where agency_id = $1 and deleted_at is null group by status`, [ctx.agency.id]),
    query(`select p.id, p.number, p.title, p.audience, p.channels, p.scheduled_at, p.submitted_at, p.drafted_by, u.name as drafted_by_name from o_marketing_post p left join "user" u on u.id = p.drafted_by where p.agency_id = $1 and p.deleted_at is null and p.status = 'pending_approval' order by p.scheduled_at asc nulls last limit 25`, [ctx.agency.id]),
    query(`select p.id, p.number, p.title, p.audience, p.submitted_at, u.name as drafted_by_name from o_marketing_post p left join "user" u on u.id = p.drafted_by where p.agency_id = $1 and p.deleted_at is null and p.status = 'counsel_review' order by p.submitted_at asc nulls last limit 25`, [ctx.agency.id]),
    query<{ expired: number; soon: number; approved: number }>(`select count(*) filter (where status = 'approved' and expires_on < $2::date)::int as expired, count(*) filter (where status = 'approved' and expires_on >= $2::date and expires_on < ($2::date + 30))::int as soon, count(*) filter (where status = 'approved' and expires_on >= $2::date)::int as approved from o_marketing_fact where agency_id = $1 and deleted_at is null`, [ctx.agency.id, t]),
    query<{ expired: number; soon: number; signed: number; requested: number }>(`select count(*) filter (where status = 'signed' and expires_on < $2::date)::int as expired, count(*) filter (where status = 'signed' and expires_on >= $2::date and expires_on < ($2::date + 30))::int as soon, count(*) filter (where status = 'signed' and (expires_on is null or expires_on >= $2::date))::int as signed, count(*) filter (where status = 'requested')::int as requested from o_marketing_consent where agency_id = $1 and deleted_at is null`, [ctx.agency.id, t]),
    query(`select id, number, title, status, audience, channels, scheduled_at from o_marketing_post where agency_id = $1 and deleted_at is null and status in ('draft','needs_changes','pending_approval','counsel_review','approved') and scheduled_at is not null and scheduled_at >= $2 order by scheduled_at asc limit 10`, [ctx.agency.id, now()]),
    latestBrandRow(ctx.agency.id),
  ]);
  const count = (s: string) => byStatus.find((r) => r.status === s)?.n ?? 0;
  return {
    today: t, counts: { draft: count('draft'), needs_changes: count('needs_changes'), counsel_review: count('counsel_review'), pending_approval: count('pending_approval'), approved: count('approved'), published: count('published'), withdrawn: count('withdrawn') },
    waiting_for_approval: waiting, counsel_queue: counsel, facts: facts[0] ?? { expired: 0, soon: 0, approved: 0 }, consents: consents[0] ?? { expired: 0, soon: 0, signed: 0, requested: 0 }, upcoming,
    brand: { version: brand?.version ?? 0, saved_at: brand?.saved_at ?? null }, settings: settingsOf(ctx), timezone: ctx.agency.timezone,
    can: { manage: ctx.can('marketing.manage'), approve: ctx.can('marketing.approve'), create: ctx.can('marketing.manage') && ctx.can('marketing_post.create') },
  };
}

/** Posts by their planned or published time, and outreach events from Campaigns, for the content calendar. */
export async function calendar(ctx: Ctx, from: string, to: string) {
  assertMarketing(ctx);
  const posts = await query(
    `select id, number, title, status, audience, channels, coalesce(published_at, scheduled_at) as at, scheduled_at, published_at from o_marketing_post
      where agency_id = $1 and deleted_at is null and status <> 'withdrawn' and coalesce(published_at, scheduled_at) >= $2::date and coalesce(published_at, scheduled_at) < ($3::date + 1) order by 7 asc limit 1000`, [ctx.agency.id, from, to]);
  const events = ctx.can('campaign.view')
    ? await query(`select id, name, type, status, start_date, end_date, location from o_campaign where agency_id = $1 and deleted_at is null and start_date is not null and start_date <= $3::date and coalesce(end_date, start_date) >= $2::date order by start_date asc limit 500`, [ctx.agency.id, from, to])
    : [];
  const unscheduled = await query(`select id, number, title, status, audience from o_marketing_post where agency_id = $1 and deleted_at is null and scheduled_at is null and status in ('draft','needs_changes','pending_approval','counsel_review','approved') order by created_at desc limit 50`, [ctx.agency.id]);
  return { posts, events, unscheduled, timezone: ctx.agency.timezone };
}

// ----- Marketing file store -----

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export async function saveAssetFile(ctx: Ctx, assetId: string, input: { name: string; mime: string; base64: string; right_to_use_confirmed: boolean }) {
  assertMarketing(ctx, 'marketing.manage');
  const asset = await getRecord(ctx, 'marketing_asset', assetId);
  if (!input.right_to_use_confirmed) throw badRequest('Confirm that the agency has the right to use this file.');
  if (!IMAGE_TYPES.has(input.mime)) throw badRequest('Upload a PNG, JPEG, WebP or GIF image.');
  const bytes = Buffer.from(input.base64, 'base64');
  if (!bytes.length) throw badRequest('The file is empty.');
  if (bytes.length > 8 * 1024 * 1024) throw badRequest('The image is larger than 8 MB.');
  const name = input.name.replace(/[\u0000-\u001f\\/]/g, '-').trim().slice(0, 200) || 'image'; // eslint-disable-line no-control-regex
  const sha = createHash('sha256').update(bytes).digest('hex');
  const [row] = await query<{ id: string }>(`insert into marketing_file (agency_id, asset_id, name, mime, size, sha256, bytes, uploaded_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [ctx.agency.id, assetId, name, input.mime, bytes.length, sha, bytes, ctx.user.id, now()]);
  return sysUpdate(ctx, 'marketing_asset', assetId, { kind: 'image', file_id: row!.id, file_name: name, file_mime: input.mime, file_size: bytes.length, right_to_use_confirmed: true, ...(asset.status === 'approved' ? { status: 'draft', approved_by: null, approved_on: null } : {}) });
}
export async function readAssetFile(ctx: Ctx, assetId: string) {
  assertMarketing(ctx);
  const asset = await getRecord(ctx, 'marketing_asset', assetId);
  if (!asset.file_id) throw notFound('File');
  const [row] = await query<{ name: string; mime: string; bytes: Buffer }>(`select name, mime, bytes from marketing_file where id = $1 and agency_id = $2 and asset_id = $3`, [asset.file_id, ctx.agency.id, assetId]);
  if (!row) throw notFound('File');
  return row;
}
