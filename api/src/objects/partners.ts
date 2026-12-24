// The partner network: the agreements that allow member information to be sent to an organization, and the routes a referral may take to it.
// Agreements used to be two dates on the organization; those stay there as a copy of the agreements on file, for lists and older reports (modules/partners/agreements.ts).
import { badRequest, fieldError } from '../lib/errors.js';
import { defineObject, definePicklist } from '../platform/registry.js';
import { area, date, pick, ref, text, user } from './helpers.js';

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
