// Calls to the marketing API and the small facts every marketing screen shares.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { API_URL } from '../../../config';
import { activeAgency, api, ApiError } from '../../../lib/api';
import { useInvalidateRecords } from '../../../lib/records';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';

export const mkt = {
  home: '/marketing', post: (id: string) => `/marketing/posts/${id}`, library: '/marketing/library', facts: '/marketing/facts', consents: '/marketing/consents',
};

export type FindingClass = 'block' | 'counsel' | 'advise';
export interface Finding {
  key: string; rule: string; class: FindingClass; title: string; detail: string; excerpt?: string | null;
  resolved?: { outcome: 'cleared' | 'change_required'; note: string; by: string; by_name: string; at: string } | null;
}
export interface CheckResult { findings: Finding[]; summary: string; version: string; no_findings_text: string }
export interface HistoryEntry { at: string; by: string; by_name: string; action: string; note?: string; reason?: string; link?: string; finding?: string; outcome?: string; was?: string }
export interface PostDetail {
  post: RecordRow; findings: Finding[]; check_summary: string | null; check_is_stale: boolean; no_findings_text: string;
  approval: { problems: string[]; second_person: boolean; max_age_days: number | null; max_age_confirmed: boolean; is_stale: boolean; responsibility: string };
  consent: { id: string; number: string; kind: string; request_reference: string; status: string; scope: string[]; signed_on: string | null; expires_on: string | null } | null;
  consent_needed: boolean; consent_problem: string | null;
  asset: { id: string; name: string; kind: string; alt_text: string | null; file_id: string | null; file_name: string | null; status: string; shows_real_person: boolean } | null;
  timezone: string; can: { edit: boolean; approve: boolean };
}
export interface Overview {
  today: string; counts: Record<string, number>; can: { manage: boolean; approve: boolean; create: boolean }; timezone: string;
  facts: { expired: number; soon: number; approved: number }; consents: { expired: number; soon: number; signed: number; requested: number };
}
export interface CalendarEvent { id: string; name: string; type: string | null; status: string | null; start_date: string; end_date: string | null; location: string | null }
export interface ConsentUses { posts: Array<{ id: string; number: string; title: string; status: string }>; assets: Array<{ id: string; name: string; status: string }>; problem: string | null }
export interface RevokeResult { consent: RecordRow; posts: Array<{ id: string; title: string; was: string; action: string }>; assets: Array<{ id: string; name: string; action: string }> }

/** Characters each channel allows, where the channel states a limit. */
export const CHANNEL_LIMITS: Record<string, number> = { instagram: 2200, linkedin: 3000, google_business_profile: 1500, facebook: 63206 };

export function useMarketingAccess() {
  const { can } = useMeta();
  return {
    posts: can('marketing_post.view'), library: can('marketing_asset.view'), facts: can('marketing_fact.view'), consents: can('marketing_consent.view'),
    manage: can('marketing.manage'), approve: can('marketing.approve'),
    createPost: can('marketing.manage') && can('marketing_post.create'), createAsset: can('marketing.manage') && can('marketing_asset.create'), editAsset: can('marketing.manage') && can('marketing_asset.edit'),
    createFact: can('marketing.manage') && can('marketing_fact.create'), editFact: can('marketing.manage') && can('marketing_fact.edit'),
    createConsent: can('marketing.manage') && can('marketing_consent.create'), editConsent: can('marketing.manage') && can('marketing_consent.edit'),
  };
}

/** After any marketing change, marketing views and the record lists they sit on reload. */
export function useMarketingRefresh() {
  const client = useQueryClient();
  const records = useInvalidateRecords();
  return () => { void client.invalidateQueries({ queryKey: ['marketing'] }); records(); };
}

export const useOverview = (enabled = true) => useQuery({ queryKey: ['marketing', 'overview'], queryFn: () => api<Overview>('/api/marketing/overview'), enabled });
export const usePostDetail = (id: string | undefined) => useQuery({ queryKey: ['marketing', 'post', id], queryFn: () => api<PostDetail>(`/api/marketing/posts/${id}`), enabled: Boolean(id) });
export const useCalendarEvents = (from: string, to: string, enabled: boolean) => useQuery({ queryKey: ['marketing', 'calendar', from, to], queryFn: () => api<{ events: CalendarEvent[] }>(`/api/marketing/calendar?from=${from}&to=${to}`), enabled });

export interface CheckInput {
  body: string; title?: string | null; audience?: string | null; channels?: string[] | null; image_name?: string | null; image_alt?: string | null;
  is_client_story?: boolean | null; shows_real_person?: boolean | null; uses_partner_logo?: boolean | null; logo_permission_on_file?: boolean | null; consent_id?: string | null;
}
export const checkDraft = (input: CheckInput) => api<CheckResult>('/api/marketing/check', { json: input });

export const postAction = <T = RecordRow>(id: string, action: string, body: unknown = {}) => api<T>(`/api/marketing/posts/${id}/${action}`, { json: body });
export const decideFinding = (id: string, key: string, body: { outcome: 'cleared' | 'change_required'; note: string }) => api<RecordRow>(`/api/marketing/posts/${id}/findings/${key}/decide`, { json: body });
export const setItemStatus = (kind: 'assets' | 'facts', id: string, status: 'approved' | 'retired' | 'draft') => api<RecordRow>(`/api/marketing/${kind}/${id}/status`, { json: { status } });
export const uploadAssetFile = (id: string, file: { name: string; mime: string; base64: string }) => api<RecordRow>(`/api/marketing/assets/${id}/file`, { json: { ...file, right_to_use_confirmed: true } });
export const getConsentUses = (id: string) => api<ConsentUses>(`/api/marketing/consents/${id}/uses`);
export const revokeConsent = (id: string, reason: string) => api<RevokeResult>(`/api/marketing/consents/${id}/revoke`, { json: { reason } });

/** The bytes of a library image, read with the person's session. */
export async function fetchAssetImage(id: string): Promise<string> {
  const agency = activeAgency.get();
  const response = await fetch(`${API_URL}/api/marketing/assets/${id}/file`, { credentials: 'include', headers: agency ? { 'x-agency-id': agency } : {} });
  if (!response.ok) throw new ApiError(response.status, 'error', 'Could not load the image.');
  return URL.createObjectURL(await response.blob());
}

export function useDebounced<T>(value: T, ms = 500): T {
  const [state, setState] = useState(value);
  useEffect(() => { const t = setTimeout(() => setState(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return state;
}

/** The agency's calendar day (YYYY-MM-DD) of a moment. */
export const dayOf = (iso: unknown, zone: string): string => (iso ? dayjs(String(iso)).tz(zone).format('YYYY-MM-DD') : '');
/** A wall-clock time in the agency's zone, as a moment the server stores. */
export const momentFrom = (wall: string, zone: string): string => dayjs.tz(wall, zone).toISOString();

/** The file as base64, without the data-URL prefix. */
export const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result ?? '').replace(/^data:[^,]*,/, ''));
  reader.onerror = () => reject(new Error('Could not read the file.'));
  reader.readAsDataURL(file);
});

/** Why a consent cannot be relied on today, or null when it can (the server checks again when a post is approved). */
export function consentWhy(consent: RecordRow | null | undefined, today: string): string | null {
  if (!consent) return 'No signed authorization is linked';
  if (consent.status === 'revoked') return 'The authorization was revoked';
  if (consent.status !== 'signed') return 'The authorization is not signed yet';
  if (consent.expires_on && String(consent.expires_on).slice(0, 10) < today) return 'The authorization has expired';
  return null;
}
/** Every reason a library item cannot go in a post today. An empty list means it can. */
export function assetProblems(asset: RecordRow, consents: Map<string, RecordRow>, today: string): string[] {
  const out: string[] = [];
  if (asset.status === 'retired') out.push('Retired');
  else if (asset.status !== 'approved') out.push('Not approved yet');
  if (asset.kind === 'image') {
    if (asset.right_to_use_confirmed !== true) out.push('Right to use not confirmed');
    if (!asset.file_id) out.push('No image uploaded');
    if (!String(asset.alt_text ?? '').trim()) out.push('No image description');
  }
  if (asset.shows_real_person === true) {
    const why = consentWhy(asset.consent_id ? consents.get(String(asset.consent_id)) : null, today);
    if (why) out.push(`Shows a real person. ${why}`);
  }
  return out;
}
