// Which fields of a lead go along when it is converted (precedent: Salesforce "Map lead fields"). What the software always carries is fixed;
// an agency adds pairs of its own, custom fields included. Two fields pair only when a value of one is a valid value of the other.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { resolveObject } from '../../platform/engine.js';
import type { FieldDef } from '../../platform/types.js';

export const TARGETS = ['member', 'organization', 'contact', 'opportunity'] as const;
export type Target = (typeof TARGETS)[number];
export interface Pair { from: string; to: string }
type Map_ = Record<Target, Pair[]>;

/** Always carried, by convert.ts. Shown to an admin, never changed. */
const ADDRESS = ['street', 'unit', 'city', 'state', 'zip', 'county'];
const same = (keys: string[]): Pair[] => keys.map((k) => ({ from: k, to: k }));
export const FIXED: Map_ = {
  member: [...same(['first_name', 'last_name', 'date_of_birth', 'cin', 'plan_member_id', 'phone', 'email', 'preferred_contact', 'best_time', ...ADDRESS, 'ok_voicemail', 'ok_mail']), { from: 'sms_ok', to: 'ok_text' }, { from: 'consent_to_contact', to: 'ok_email' }, { from: 'language', to: 'spoken_language' }, { from: 'contact_instructions', to: 'safety_notes' }],
  organization: [{ from: 'company', to: 'name' }, ...same(['phone', 'email', ...ADDRESS, 'owner_id'])],
  contact: same(['first_name', 'last_name', 'job_title', 'phone', 'email', 'preferred_contact', 'language', 'best_time', 'contact_instructions', 'consent_to_contact', 'sms_ok', 'ok_voicemail', 'ok_mail', 'consent_method', 'consent_on', 'do_not_contact', 'owner_id']),
  opportunity: [{ from: 'need', to: 'description' }, ...same(['campaign_id', 'owner_id'])],
};

const WORDS = ['text', 'email', 'phone', 'url']; const FIGURES = ['number', 'currency', 'percent'];
/** Null when a value of `from` always fits `to`; else why it does not. */
export function misfit(from: FieldDef, to: FieldDef): string | null {
  const no = `${from.label} does not fit ${to.label}.`;
  if (from.sensitive && !to.sensitive) return `${from.label} is hidden for some roles and ${to.label} is not.`;
  if (to.format && to.format !== from.format) return no;
  if (WORDS.includes(from.type) && to.type === 'textarea') return null;
  if (WORDS.includes(from.type) && to.type === 'text') return to.maxLength && (from.maxLength ?? 255) > to.maxLength ? `${to.label} allows only ${to.maxLength} characters.` : null;
  if (FIGURES.includes(from.type) && FIGURES.includes(to.type)) return null;
  if (from.type === 'picklist' && to.type === 'multipicklist') return from.picklist === to.picklist ? null : `${from.label} and ${to.label} use different picklists.`;
  if (from.type !== to.type) return no;
  if (['picklist', 'multipicklist'].includes(from.type) && from.picklist !== to.picklist) return `${from.label} and ${to.label} use different picklists.`;
  if (from.type === 'lookup' && from.ref !== to.ref) return no;
  if (from.type === 'textarea' && to.maxLength && (from.maxLength ?? Infinity) > to.maxLength) return `${to.label} allows only ${to.maxLength} characters.`;
  return null;
}
const plain = (f: FieldDef) => !f.readOnly && !f.ownControl && !['json', 'autonumber'].includes(f.type);
async function sides(ctx: Ctx, target: Target) {
  const lead = await resolveObject(ctx.agency.id, 'lead'); const other = await resolveObject(ctx.agency.id, target); const fixed = new Set(FIXED[target].map((p) => p.to));
  return { lead, other, from: lead.fields.filter((f) => plain(f) && !['status', 'type'].includes(f.key)), to: other.fields.filter((f) => plain(f) && !fixed.has(f.key) && f.key !== other.base.stageField && f.key !== 'status') };
}
const stored = (settings: Record<string, unknown> | null | undefined): Map_ => {
  const own = ((settings?.crm ?? {}) as { field_map?: Partial<Map_> }).field_map ?? {};
  return Object.fromEntries(TARGETS.map((t) => [t, Array.isArray(own[t]) ? own[t] : []])) as Map_;
};

/** The agency's own pairs, filled from this lead. A pair whose field was removed since, or no longer fits, is passed over. */
export async function mappedValues(ctx: Ctx, target: Target, lead: Record<string, unknown>): Promise<Record<string, unknown>> {
  const pairs = stored(ctx.agency.settings)[target]; if (!pairs.length) return {};
  const { from, to } = await sides(ctx, target); const out: Record<string, unknown> = {};
  for (const p of pairs) {
    const a = from.find((f) => f.key === p.from); const b = to.find((f) => f.key === p.to); const value = lead[p.from];
    if (!a || !b || misfit(a, b) || value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) continue;
    out[b.key] = a.type === 'picklist' && b.type === 'multipicklist' ? [value] : value;
  }
  return out;
}

const pair = z.object({ from: z.string().max(80), to: z.string().max(80) });
const input = z.object({
  member: z.array(pair).max(50).describe('Pairs of a lead field and a member field'), organization: z.array(pair).max(50).describe('Pairs of a lead field and an organization field'),
  contact: z.array(pair).max(50).describe('Pairs of a lead field and a contact field'), opportunity: z.array(pair).max(50).describe('Pairs of a lead field and an opportunity field'),
});
defineAction({
  name: 'get_lead_field_map', title: 'Get lead field mapping', effect: 'read', permission: ['setup.customize'], description: 'Which lead fields go to the member, organization, contact and opportunity when a lead is converted, and which fields can be added.', input: z.object({}),
  run: async (ctx) => {
    const own = stored(ctx.agency.settings);
    return { targets: await Promise.all(TARGETS.map(async (t) => {
      const { lead, other, from, to } = await sides(ctx, t); const named = (f: FieldDef) => ({ key: f.key, label: f.label, custom: f.custom === true });
      return {
        key: t, label: other.label, own: own[t], fixed: FIXED[t].flatMap((p) => { const a = lead.fieldMap.get(p.from); const b = other.fieldMap.get(p.to); return a && b ? [{ from: a.label, to: b.label }] : []; }),
        // Each lead field with the fields it fits, so the screen offers nothing that would be refused.
        from: from.map((f) => ({ ...named(f), fits: to.filter((b) => !misfit(f, b)).map((b) => b.key) })).filter((f) => f.fits.length), to: to.map(named),
      };
    })) };
  },
});
defineAction({
  name: 'save_lead_field_map', title: 'Save lead field mapping', effect: 'change', permission: ['setup.customize'], description: 'Saves which extra lead fields go along at conversion. Fields that do not fit each other are refused.', input,
  run: async (ctx, i) => {
    for (const t of TARGETS) {
      const { from, to } = await sides(ctx, t);
      for (const p of i[t]) {
        const a = from.find((f) => f.key === p.from); const b = to.find((f) => f.key === p.to);
        if (!a || !b) throw fieldError(t, 'A field in the mapping no longer exists. Remove it and save again.');
        const why = misfit(a, b); if (why) throw fieldError(t, why);
        if (i[t].filter((x) => x.to === p.to).length > 1) throw fieldError(t, `${b.label} is mapped twice.`);
      }
    }
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{crm}', coalesce(settings->'crm', '{}'::jsonb) || $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify({ field_map: i })]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'lead', summary: 'Changed the lead field mapping', ip: ctx.ip });
    return i;
  },
});
