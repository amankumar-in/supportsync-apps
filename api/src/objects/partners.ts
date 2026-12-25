// The partner network: the agreements that allow member information to be sent to an organization, and the routes a referral may take to it.
// Agreements used to be two dates on the organization; those stay there as a copy of the agreements on file, for lists and older reports (modules/partners/agreements.ts).
import { isSystemWrite } from './clinical.js';
import { badRequest, fieldError } from '../lib/errors.js';
import { defineObject, definePicklist } from '../platform/registry.js';
import { rewritten } from '../platform/signed.js';
import { area, date, datetime, email, phone, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
// Locked: whether member information may be sent electronically depends on them.
definePicklist('partner_agreement_type', 'Agreement', [c('baa', 'Business associate agreement (BAA)'), c('mou', 'Memorandum of understanding (MOU)'), c('data_sharing', 'Data sharing agreement'), c('dxf', 'California Data Exchange Framework agreement'), c('other', 'Other agreement')], true);
definePicklist('partner_route_kind', 'Referral route', [c('secure_link', 'Secure link by email'), c('secure_email', 'Secure email'), c('fax', 'Fax'), c('portal', 'Organization’s portal'), c('hie', 'Health information exchange'), c('mail', 'Mail'), c('phone', 'Phone')], true);

defineObject({
  key: 'partner_agreement', label: 'Partner agreement', plural: 'Partner agreements', group: 'crm', icon: 'file-protect', writePermission: 'partners.manage', dateField: 'expires_on',
  description: 'Agreements that allow member information to be shared with an organization',
  nameTemplate: '{type} {organization_id}',
  fields: [
    ref('organization_id', 'Organization', 'organization', { required: true }), pick('type', 'Agreement', 'partner_agreement_type', { required: true }), text('title', 'Title', { maxLength: 200, searchable: true }),
    date('signed_on', 'Signed date', { required: true, dates: 'not_future' }), date('starts_on', 'Start date'), date('expires_on', 'Expiration date', { after: 'signed_on', help: 'Leave blank if the agreement has no end date.' }),
    ref('document_id', 'Signed agreement', 'document'), date('ended_on', 'Ended early', { dates: 'not_future' }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Agreement', columns: 2, fields: ['organization_id', 'type', 'title', 'signed_on', 'starts_on', 'expires_on', 'ended_on', 'document_id', 'notes'] }],
  listColumns: ['organization_id', 'type', 'signed_on', 'expires_on', 'ended_on'],
  defaultSort: { field: 'expires_on', dir: 'asc' },
  // The agreement was signed as it stands. Later it can be ended or annotated, and an empty field filled.
  hooks: { beforeDelete: (_ctx, raw) => { if (raw.signed_on) throw badRequest('Signed agreements are part of the legal record and can’t be deleted. End the agreement, or mark it as entered in error when it should not be here at all.'); }, beforeSave: (ctx, next, existing) => {
    if (existing?.signed_on && !isSystemWrite(next) && rewritten(next, existing, (k) => ['ended_on', 'notes', 'owner_id', 'sensitive_tags'].includes(k), ['title', 'starts_on', 'expires_on', 'document_id']).length) throw badRequest('This agreement is signed and cannot be changed. End it and record the new one.');
  } },
});

/** What each kind of route needs, in the words of its form. */
export const ROUTE_VALUE: Record<string, { label: string; pattern?: RegExp; problem?: string }> = {
  secure_link: { label: 'Email', pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, problem: 'Enter an email address.' }, secure_email: { label: 'Email', pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, problem: 'Enter an email address.' },
  fax: { label: 'Fax number', pattern: /^\D*1?\D*(\d\D*){10}$/, problem: 'Enter a 10-digit fax number.' }, phone: { label: 'Phone number', pattern: /^\D*1?\D*(\d\D*){10}$/, problem: 'Enter a 10-digit phone number.' },
  portal: { label: 'Address of the portal', pattern: /^https:\/\/\S+$/, problem: 'Enter an address that starts with https://.' }, hie: { label: 'Direct address or network name' }, mail: { label: 'Mailing address' },
};
defineObject({
  key: 'partner_route', label: 'Referral route', plural: 'Referral routes', group: 'crm', icon: 'send', writePermission: 'partners.manage',
  description: 'Where referrals to an organization may be sent, each confirmed by a person',
  nameTemplate: '{kind} {value}',
  fields: [
    ref('organization_id', 'Organization', 'organization', { required: true }), pick('kind', 'Referral route', 'partner_route_kind', { required: true }), text('value', 'Address or number', { required: true, searchable: true, maxLength: 300 }), ref('contact_id', 'Contact', 'contact'),
    text('confirmed_with', 'Confirmed with', { required: true, maxLength: 200, help: 'The person at the organization who confirmed this route.' }), date('confirmed_on', 'Confirmation date', { required: true, default: '$today', dates: 'not_future' }), user('confirmed_by', 'Confirmed by', { readOnly: true }),
    pick('status', 'Status', 'active_status', { default: 'active' }), area('notes', 'Instructions'),
  ],
  sections: [{ key: 'main', label: 'Referral route', columns: 2, fields: ['organization_id', 'kind', 'value', 'contact_id', 'confirmed_with', 'confirmed_on', 'confirmed_by', 'status', 'notes'] }],
  listColumns: ['organization_id', 'kind', 'value', 'confirmed_with', 'confirmed_on', 'status'],
  defaultSort: { field: 'confirmed_on', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const value = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
      const rule = ROUTE_VALUE[String(value('kind'))]; if (rule?.pattern && !rule.pattern.test(String(value('value') ?? '').trim())) throw fieldError('value', rule.problem!);
      // A new number is a new route: the confirmation belongs to the number that was confirmed.
      if (existing && next.value !== undefined && next.value !== existing.value && next.confirmed_on === undefined && next.confirmed_with === undefined) throw fieldError('confirmed_with', 'The address changed. Enter who confirmed the new one, and when.');
      if (!existing || next.value !== undefined || next.confirmed_with !== undefined || next.confirmed_on !== undefined) next.confirmed_by = ctx.userId;
      if (value('contact_id')) { const [p] = await ctx.query<{ organization_id: string | null }>(`select organization_id from o_contact where id = $1 and agency_id = $2`, [value('contact_id'), ctx.agencyId]); if (p && p.organization_id && p.organization_id !== value('organization_id')) throw badRequest('Contact: choose a person of this organization.'); }
    },
  },
});

defineObject({
  key: 'partner_user', label: 'Partner user', plural: 'Partner users', group: 'crm', icon: 'contacts', writePermission: 'partners.manage',
  description: 'People at an organization who can sign in to the partner page',
  nameField: 'name',
  fields: [
    ref('organization_id', 'Organization', 'organization', { required: true }), text('name', 'Full name', { required: true, searchable: true, maxLength: 200 }), email('email', 'Email', { required: true, searchable: true }), text('job_title', 'Job title', { maxLength: 200 }), phone('phone', 'Phone'), ref('contact_id', 'Contact', 'contact'),
    pick('status', 'Status', 'active_status', { default: 'active' }), datetime('invited_at', 'Invitation sent', { readOnly: true }), datetime('last_sign_in_at', 'Last sign-in', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Partner user', columns: 2, fields: ['organization_id', 'name', 'email', 'job_title', 'phone', 'contact_id', 'status', 'invited_at', 'last_sign_in_at'] }],
  listColumns: ['name', 'organization_id', 'email', 'status', 'last_sign_in_at'],
  defaultSort: { field: 'name', dir: 'asc' },
  outOfUse: { field: 'status', values: ['inactive'] },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const value = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]); if (typeof next.email === 'string') next.email = next.email.trim().toLowerCase();
      if (existing && next.organization_id !== undefined && next.organization_id !== existing.organization_id) throw fieldError('organization_id', 'A partner user belongs to one organization. Make a new one for the other organization.');
      // One address opens one organization, so that nobody has to choose whose referrals they see.
      const [other] = await ctx.query<{ name: string }>(`select o.name from o_partner_user u join o_organization o on o.id = u.organization_id where u.agency_id = $1 and lower(u.email) = $2 and u.deleted_at is null and u.status = 'active' and u.id is distinct from $3 limit 1`, [ctx.agencyId, String(value('email') ?? '').toLowerCase(), existing?.id ?? null]);
      if (other && value('status') !== 'inactive') throw fieldError('email', `This email already belongs to a partner user of ${other.name}.`);
      if (value('contact_id')) { const [p] = await ctx.query<{ organization_id: string | null }>(`select organization_id from o_contact where id = $1 and agency_id = $2`, [value('contact_id'), ctx.agencyId]); if (p && p.organization_id && p.organization_id !== value('organization_id')) throw fieldError('contact_id', 'Contact: choose a person of this organization.'); }
    },
  },
});
