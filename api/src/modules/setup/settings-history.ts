// The settings pages in the setup history. Each area of settings is one part of `agency.settings`, saved by its own page. The database itself writes a numbered version
// whenever a person changes such a part, so no page can forget to and a new settings page has its versions from the first day.
// Precedent: Salesforce Setup Audit Trail, with the earlier state kept so that it can be put back.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { registerSetupItem, type SetupState } from '../../platform/setup-history.js';

/** The areas of settings: the name people know and the page that changes them. `own`: turning it on or off has rules of its own, so an earlier version is put back on its page. */
export const SETTING_AREAS: Record<string, { label: string; to: string; own?: true }> = {
  scheduling: { label: 'Scheduling rules', to: '/admin/scheduling' }, outside_calendars: { label: 'Outside calendars', to: '/admin/scheduling' }, visits: { label: 'Video visits', to: '/admin/video-visits' }, eligibility: { label: 'Eligibility settings', to: '/billing/setup' },
  billing: { label: 'Billing setup', to: '/billing/setup', own: true }, crm: { label: 'CRM settings', to: '/admin/crm' }, clinical: { label: 'Clinical settings', to: '/setup/forms' }, casework: { label: 'Authorization alerts', to: '/admin/scheduling' }, todo: { label: 'Task settings', to: '/admin/todo' },
  compliance: { label: 'Compliance settings', to: '/admin/compliance', own: true }, workforce: { label: 'Staff settings', to: '/workforce/settings' }, funding: { label: 'Funding settings', to: '/workforce/settings' }, time: { label: 'Time card settings', to: '/admin/time-cards', own: true },
  foster: { label: 'Foster care settings', to: '/admin/foster-care', own: true }, meds: { label: 'Medications and orders', to: '/admin/medications', own: true }, prescribing: { label: 'Prescribing', to: '/admin/medications', own: true }, health_exchange: { label: 'Health record sharing', to: '/admin/integrations' },
  immunization_registry: { label: 'Immunization registry', to: '/admin/integrations', own: true }, quality: { label: 'Quality measures', to: '/reports' }, records: { label: 'Deleted records', to: '/admin/deleted-records' }, imports: { label: 'Imports', to: '/imports' }, ai: { label: 'AI writing', to: '/admin/assistant', own: true },
  assistant: { label: 'Assistant', to: '/admin/assistant', own: true }, portal: { label: 'Member website', to: '/admin/member-app' }, documents: { label: 'Document settings', to: '/admin/documents' }, reports: { label: 'Report settings', to: '/reports' }, security: { label: 'Security policy', to: '/admin/security', own: true },
  numbering: { label: 'Record numbers', to: '/setup/defaults' }, formats: { label: 'Formats for new staff', to: '/setup/defaults' }, hours: { label: 'Business hours', to: '/setup/agency' }, fiscal: { label: 'Fiscal year', to: '/setup/agency' },
};
const names = Object.entries(SETTING_AREAS).map(([k, a]) => `when '${k}' then '${a.label.replace(/'/g, "''")}'`).join(' ');

registerDdl(
  // Keys and passwords do not enter the history: only that one was there (the same words as withoutSecrets in platform/setup-history.ts).
  `create or replace function setup_without_secrets(v jsonb) returns jsonb language plpgsql immutable as $f$ declare o jsonb; begin
     if jsonb_typeof(v) = 'object' then select coalesce(jsonb_object_agg(k, case when k ~* '(pass(word|phrase|code)|secret|token|api_?key|private_?key|credential(?!s?_suffix)|authorization_header|^auth$)' and jsonb_typeof(x) = 'string' and x <> '""' then '"(secret)"'::jsonb else setup_without_secrets(x) end), '{}') into o from jsonb_each(v) as e(k, x); return o;
     elsif jsonb_typeof(v) = 'array' then select coalesce(jsonb_agg(setup_without_secrets(x) order by n), '[]') into o from jsonb_array_elements(v) with ordinality as e(x, n); return o; end if; return v; end $f$`,
  `create or replace function agency_settings_kept() returns trigger language plpgsql as $f$ declare area text; who text := coalesce(current_setting('app.user', true), ''); was jsonb; is_now jsonb; begin
     if who = '' or old.settings is not distinct from new.settings then return null; end if;
     foreach area in array array[${Object.keys(SETTING_AREAS).map((k) => `'${k}'`).join(', ')}] loop
       if old.settings -> area is distinct from new.settings -> area then
         was := setup_without_secrets(old.settings -> area); is_now := setup_without_secrets(new.settings -> area); perform pg_advisory_xact_lock(hashtext(new.id::text || ':setting:' || area));
         insert into setup_change (agency_id, kind, item, label, number, before, after, source, user_id, user_name, at)
           select new.id, 'setting', area, case area ${names} end, coalesce(max(number), 0) + 1, was, is_now, coalesce(nullif(current_setting('app.setup_source', true), ''), 'change'), who, (select name from "user" where id = who), case when new.updated_at is distinct from old.updated_at then new.updated_at else now() end
             from setup_change where agency_id = new.id and kind = 'setting' and item = area;
       end if;
     end loop; return null; end $f$`,
  `create or replace trigger agency_settings_kept after update of settings on agency for each row execute function agency_settings_kept()`,
);

const readArea = async (ctx: Ctx, area: string) => ((await query<{ v: SetupState }>(`select setup_without_secrets(settings -> $2) as v from agency where id = $1`, [ctx.agency.id, area]))[0]?.v ?? null);
registerSetupItem({
  kind: 'setting', label: 'Settings', permission: 'setup.agency', read: readArea,
  apply: async (ctx, area, state, how) => {
    const def = SETTING_AREAS[area]; if (!def || def.own) throw badRequest(`${def?.label ?? 'This'} is changed back on its own page.`);
    // The trigger writes the version; the source tells it that an earlier one was put back.
    await query(`with s as (select set_config('app.setup_source', $4, true)) update agency set settings = case when $2::jsonb is null then settings - $3::text else jsonb_set(settings, array[$3::text], $2::jsonb) end, updated_at = $5 from s where id = $1`, [ctx.agency.id, state === null ? null : JSON.stringify(state), area, how.source, now()]);
    ctx.agency.settings = (await query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [ctx.agency.id]))[0]!.settings; invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `Put back an earlier version of ${def.label}`, ip: ctx.ip });
  },
});
export const settingIsOwn = (area: string) => Boolean(SETTING_AREAS[area]?.own);
