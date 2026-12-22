// Card scans: sending the photos, running the named actions, and showing a photo that needs the sign-in to load.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { fetchBytes } from '../documents/api';

export type CardKind = 'insurance' | 'id';
export type Side = 'front' | 'back';
export interface ValueRow { field: string; label: string; read: string | null; read_label: string | null; confidence: 'high' | 'check' | null; from: string | null; side: Side | null; current: string | null; current_label: string | null }
export interface ScanView {
  id: string; kind: CardKind; source: string; status: 'open' | 'saved' | 'discarded'; card: string | null; has_back: boolean; note: string | null; read: boolean; problem: string | null; taken_at: string; taken_by: string | null;
  member: { id: string; name: string } | null; coverage_id: string | null; coverages: Array<{ id: string; label: string; values: Record<string, string | null> }>;
  values: ValueRow[]; warnings: string[]; expires_on: string | null; matches: Array<{ id: string; name: string; reasons: string[] }>; can_save: boolean;
}
export interface MemberCard { coverage_id: string; payer: string | null; member_number_text: string | null; card_front_id: string; card_back_id: string | null; taken_on: string | null }

/** Runs a named server action. */
export const act = <T>(name: string, input: Record<string, unknown>) => api<T>(`/api/actions/${name}`, { json: input });

export async function sendPhotos(input: { kind: CardKind; memberId?: string; coverageId?: string; front: File; back: File | null }): Promise<string> {
  const form = new FormData();
  form.append('kind', input.kind);
  if (input.memberId) form.append('member_id', input.memberId);
  if (input.coverageId) form.append('coverage_id', input.coverageId);
  form.append('front', input.front, input.front.name);
  if (input.back) form.append('back', input.back, input.back.name);
  return (await api<{ scan_id: string }>('/api/cards/scans', { method: 'POST', body: form })).scan_id;
}

export const useMemberCards = (memberId: string | null | undefined, enabled = true) => useQuery({ queryKey: ['cards', 'member', memberId], enabled: Boolean(memberId) && enabled, queryFn: () => api<{ cards: MemberCard[]; capture: 'camera' | 'file' | null }>(`/api/cards/members/${memberId}`) });
export const useOpenScans = (memberId: string, enabled = true) => useQuery({ queryKey: ['cards', 'open', memberId], enabled, queryFn: () => act<{ scans: Array<{ id: string; kind: CardKind; source: string; taken_at: string; taken_by: string | null }> }>('list_card_scans', { member_id: memberId }) });

/** A photo behind the sign-in, as an address an <img> can use. */
export function usePhoto(path: string | null): { url: string | null; failed: boolean } {
  const [got, setGot] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!path) return undefined;
    let url = ''; let gone = false;
    fetchBytes(path).then((f) => { if (gone) return; url = URL.createObjectURL(new Blob([f.data], { type: f.type })); setGot({ path, url }); }).catch(() => { if (!gone) setGot({ path, url: null }); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [path]);
  const mine = got && got.path === path ? got : null;
  return { url: mine?.url ?? null, failed: Boolean(mine && !mine.url) };
}
