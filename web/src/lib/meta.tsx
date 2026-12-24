import { LoadFailures } from './load-failures';
import { setDisplayTimeZone, setFormats, setOwnTimeZone } from './format';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { api, ApiError } from './api';
import type { FieldDef, Meta, ObjectDef, Picklist, PicklistOption } from './types';

interface MetaContextValue {
  meta: Meta;
  object: (key: string) => ObjectDef | undefined;
  field: (object: string, key: string) => FieldDef | undefined;
  picklist: (key: string | undefined) => Picklist | undefined;
  option: (picklist: string | undefined, value: unknown) => PicklistOption | undefined;
  can: (permission: string) => boolean;
  personName: (id: unknown) => string;
  refresh: () => Promise<void>;
}

const MetaContext = createContext<MetaContextValue | null>(null);

export const SYSTEM_FIELDS: Record<string, FieldDef> = {
  /** Not stored fields: a list of members, contacts, leads or organizations, or of records about a member, by group; contacts and leads by campaign. */
  campaign_member: { key: 'campaign_member', label: 'In campaign', type: 'lookup', ref: 'campaign' } as FieldDef,
  member_group: { key: 'member_group', label: 'Group', type: 'lookup', ref: 'member_group' } as FieldDef,
  owner_id: { key: 'owner_id', label: 'Owner', type: 'user' },
  created_at: { key: 'created_at', label: 'Created', type: 'datetime', readOnly: true },
  updated_at: { key: 'updated_at', label: 'Last changed', type: 'datetime', readOnly: true },
  created_by: { key: 'created_by', label: 'Created by', type: 'user', readOnly: true },
  updated_by: { key: 'updated_by', label: 'Last changed by', type: 'user', readOnly: true },
};

export function useMetaQuery() {
  return useQuery({ queryKey: ['meta'], queryFn: () => api<Meta>('/api/meta'), staleTime: 5 * 60_000,
    // While the server restarts (a new version going out) the page waits and tries again by itself; a refusal is shown at once.
    retry: (n, e) => n < 30 && (!(e instanceof ApiError) || e.status >= 500), retryDelay: 2000 });
}

export function MetaProvider({ meta, children }: { meta: Meta; children: ReactNode }) {
  // Every formatted date-time follows the agency's time zone, or the one this person chose under Settings, Region. Never the browser's.
  setDisplayTimeZone(meta.agency.timezone); setOwnTimeZone(ownZone(meta)); setFormats(meta.formats);
  const client = useQueryClient();
  const refresh = useCallback(async () => { await client.invalidateQueries({ queryKey: ['meta'] }); }, [client]);
  const value = useMemo<MetaContextValue>(() => {
    const objects = new Map(meta.objects.map((o) => [o.key, o]));
    const picklists = new Map(meta.picklists.map((p) => [p.key, p]));
    const people = new Map(meta.people.map((p) => [p.id, p.name]));
    const permissions = new Set(meta.permissions);
    const fosterOn = (meta.agency.settings.foster as { on?: boolean } | undefined)?.on === true;
    const medsOn = (meta.agency.settings.meds as { on?: boolean } | undefined)?.on === true;
    const rxOn = (meta.agency.settings.prescribing as { on?: boolean } | undefined)?.on === true;
    const time = meta.agency.settings.time as { on?: boolean; expenses?: boolean } | undefined;
    return {
      meta,
      object: (key) => objects.get(key),
      field: (object, key) => objects.get(object)?.fields.find((f) => f.key === key) ?? SYSTEM_FIELDS[key],
      picklist: (key) => (key ? picklists.get(key) : undefined),
      option: (key, value) => (key ? picklists.get(key)?.options.find((o) => o.value === value) : undefined),
      // Foster care and medication administration show only at an agency that turned them on, and to roles that work with them.
      can: (needs) => needs.split('&').every((permission) => (permission === 'feature.foster_care' ? fosterOn && (permissions.has('foster_home.view') || permissions.has('foster_placement.view')) : permission === 'feature.medications' ? medsOn && permissions.has('med_order.view') : permission === 'feature.prescribing' ? rxOn && permissions.has('prescription.view') : permission === 'feature.time_clock' ? time?.on === true && permissions.has('time_card.view') : permission === 'feature.expenses' ? time?.expenses !== false && permissions.has('staff_expense.view') : permission === 'feature.prior_system' ? (meta.agency.settings.prior_system as { on?: boolean } | undefined)?.on === true && permissions.has('legacy_record.view') : permissions.has(permission))),
      personName: (id) => (typeof id === 'string' ? people.get(id) ?? (id.startsWith('api:') ? 'Another system (API)' : /^system(-automation)?$/.test(id) ? 'SupportSync automation' : 'Unknown person') : ''),
      refresh,
    };
  }, [meta, refresh]);
  return <MetaContext.Provider value={value}>{children}<LoadFailures /></MetaContext.Provider>;
}

const ownZone = (meta: Meta) => (meta.membership.preferences?.calendar as { time_zone?: string | null } | undefined)?.time_zone ?? null;
/** The zone in which times are shown and typed: the person's own, or the agency's. */
export const useClockZone = (): string => { const meta = useContext(MetaContext)?.meta; const agency = useAgencyZone(); return (meta && ownZone(meta)) || agency; };
/** For a part that also stands on a page without a sign-in, where there is no agency to ask. */
export const useAgencyZone = (): string => useContext(MetaContext)?.meta.agency.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

export function useMeta(): MetaContextValue {
  const value = useContext(MetaContext);
  if (!value) throw new Error('useMeta outside MetaProvider');
  return value;
}

/** The workspace SupportSync's own sales team works in. */
export const isCompany = (meta: Meta): boolean => (meta.agency.settings.platform as { company?: boolean } | undefined)?.company === true;
