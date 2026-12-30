// Shared by the Staff screens: the page frame, the data calls and the labels for states.
import { PartsFrame } from '../../../platform/PartsFrame';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Avatar, Typography } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { initials, formatNumber } from '../../../lib/format';
import '../../../styles/workforce.css';
import { toneOf } from '../../../ui/tone';
import { Status, Head, Page } from '../../../ui/Page';
import { viewPath, type ViewDef } from '../../../platform/Views';

/** A page of the Staff area. */
export function StaffPageFrame({ title, about, actions, children, tag }: { title: ReactNode; about?: ReactNode; actions?: ReactNode; children: ReactNode; tag?: ReactNode }) {
  return <Page className="l-flex l-col l-g12"><Head title={title} status={tag} about={about} actions={actions} />{children}</Page>;
}

/** Staff, the page the area opens: the directory, the onboarding and offboarding checklists and productivity were pages of their own until 2026-12-26 and are its views (`platform/Views.tsx`). */
export type PeopleView = 'directory' | 'files' | 'onboarding' | 'productivity';
export const PEOPLE_VIEWS: Array<ViewDef<PeopleView>> = [{ key: 'directory', label: 'Directory' }, { key: 'files', label: 'Staff files' }, { key: 'onboarding', label: 'Onboarding', may: ['workforce.manage', 'workforce.hr'] }, { key: 'productivity', label: 'Productivity' }];
export const peopleView = (view: PeopleView, query = '') => viewPath('/workforce/staff', 'directory', view, query);
export function PeopleFrame({ actions, bare, children }: { actions?: ReactNode; bare?: boolean; children: ReactNode }) { return <PartsFrame className="wf-page" title="Staff" named views={PEOPLE_VIEWS} bare={bare} actions={actions}>{children}</PartsFrame>; }

export const useWorkforce = <T,>(path: string, enabled = true) => useQuery({ queryKey: ['workforce', path], queryFn: () => api<T>(`/api/workforce/${path}`), enabled });
export function useWorkforceRefresh() {
  const client = useQueryClient();
  return () => { void client.invalidateQueries({ queryKey: ['workforce'] }); void client.invalidateQueries({ queryKey: ['records'] }); };
}

export interface Person {
  user_id: string; name: string; email: string; image: string | null; role_key: string; role_name: string; team_name: string | null; account_status: string; last_sign_in?: string | null; profile_id: string | null;
  preferred_name: string | null; legal_name: string | null; job_title: string | null; department: string | null; site_id: string | null; site_name?: string | null; employment_type: string | null; status: string | null; start_date: string | null; end_date: string | null;
  supervisor_id: string | null; supervisor_name?: string | null; /** By full name with the letters of the license. */ clinical_supervisor?: string | null; can_supervise: boolean; credential_suffix: string | null; npi: string | null; languages: string[]; specialties: string[]; populations: string[];
  work_phone: string | null; work_email: string | null; photo_url: string | null; caseload_capacity: number | null; program_ids: string[]; availability_note: string | null; about: string | null; pronouns: string | null;
  /** Roles beside the main one, by name. */ more_roles?: string[]; /** Sensitive tags they may open, for whoever manages users. */ tags?: string[]; caseload?: number; caseload_backup?: number; direct_reports?: number; is_external?: boolean; external_organization?: string | null; staff_classification?: string | null;
}

/** One status per person: whether they may sign in comes first, then where they are in their employment. */
export const statusOf = (p: Pick<Person, 'account_status' | 'status'>) => (p.account_status === 'invited' ? 'invited' : p.account_status !== 'active' ? 'former' : p.status);

export const STATUS: Record<string, { label: string; color?: string }> = {
  active: { label: 'Active', color: 'green' }, invited: { label: 'Invited', color: 'blue' }, onboarding: { label: 'Onboarding', color: 'blue' }, on_leave: { label: 'On leave', color: 'gold' }, offboarding: { label: 'Offboarding', color: 'orange' }, former: { label: 'Inactive' },
};
export const StatusTag = ({ status }: { status: string | null | undefined }) => { const s = STATUS[status ?? 'active'] ?? { label: status ?? '' }; return <Status tone={toneOf(s.color)}>{s.label}</Status>; };

export const CREDENTIAL_STATE: Record<string, { label: string; color?: string }> = {
  expired: { label: 'Expired', color: 'red' }, due_30: { label: 'Expires within 30 days', color: 'volcano' }, due_60: { label: 'Expires within 60 days', color: 'orange' }, due_90: { label: 'Expires within 90 days', color: 'gold' },
  missing_expiry: { label: 'Expiration date missing', color: 'orange' }, not_verified: { label: 'Not verified', color: 'orange' }, missing_type: { label: 'License type missing', color: 'orange' }, missing_standing: { label: 'Standing missing', color: 'orange' },
  missing_evidence: { label: 'Missing proof', color: 'magenta' }, pending_verification: { label: 'Pending verification', color: 'blue' }, current: { label: 'Current', color: 'green' }, no_expiry: { label: 'No expiration', color: 'green' },
};
export const CredentialTag = ({ state }: { state: string | null | undefined }) => { const s = CREDENTIAL_STATE[state ?? ''] ?? { label: state ?? '' }; return <Status tone={toneOf(s.color)}>{s.label}</Status>; };

export function PersonCell({ person, sub, own }: { own?: boolean; person: { user_id: string; name: string; image?: string | null; photo_url?: string | null; credential_suffix?: string | null }; sub?: ReactNode }) {
  return (
    <span className="wf-person l-mid l-iflex l-g10 l-min0">
      <Avatar size={32} src={person.photo_url ?? person.image ?? undefined}>{initials(person.name)}</Avatar>
      <span className="wf-person-text">
        <Link to={`/workforce/staff/${person.user_id}`} className={own ? 'ss-row-link' : undefined}>{person.name}{person.credential_suffix ? `, ${person.credential_suffix}` : ''}</Link>
        {sub ? <Typography.Text type="secondary">{sub}</Typography.Text> : null}
      </span>
    </span>
  );
}

export const caseloadText = (caseload: number, capacity: number | null | undefined) => (capacity == null ? String(caseload) : `${caseload} of ${capacity}`);

/** A number with its noun, right for 1: "1 day", "3 days". */
export const count = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;
