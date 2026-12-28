// The frame of compliance: one list of everything it holds, named at the left of the open one with what is open counted beside each. On a phone the
// top bar names the open one and a press shows the others. Precedent: the side list of a program in Vanta and the shared inboxes of Front.
import { useQuery } from '@tanstack/react-query';
import { useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useViews } from '../../platform/Views';
import { NameSlot } from '../../ui/Frame';
import { Icon } from '../../ui/Icon';
import { ViewSwitch } from '../../ui/ListBar';
import { Head, Page } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { TestData } from './CaseFacts';
import { COMPLIANCE_VIEWS } from './views';
import '../../styles/intake.css';
import '../../styles/compliance.css';

export interface Item { object: string; id: string; number: string | null; title: string; status: string; status_list: string; due_on: string | null; days_left: number | null; assigned_name: string | null; path: string }
export interface Entry { key: string; label: string; group: string; to: string; object?: string; count?: number; late?: boolean }
export const useItems = (mine: boolean, enabled = true) => useQuery({ queryKey: ['compliance', 'items', mine], enabled, queryFn: () => api<{ items: Item[]; manages: boolean }>(`/api/compliance/items?mine=${mine}`) });

/** Every list this person may open, in the order of the side list. */
export function useLists(): Entry[] {
  const { can } = useMeta(); const { mine } = useViews(COMPLIANCE_VIEWS); const may = (view: string) => mine.some((v) => v.key === view);
  const q = useItems(false, may('items')); const open = q.data?.items ?? []; const manages = can('compliance.manage');
  const counted = (o?: string) => { const rows = open.filter((i) => !o || i.object === o); return { count: rows.length, late: rows.some((i) => i.days_left !== null && i.days_left < 0) }; };
  const item = (key: string, label: string, group: string, show: boolean, more: Partial<Entry> = {}) => ({ key, label, group, show: show && may('items'), to: key === 'open' ? '/compliance' : `/compliance?tab=${key}`, ...more });
  const program = (key: string, label: string, group: string, object: string, show: boolean) => ({ key, label, group, object, show: show && may('program') && can(`${object}.view`), to: `/compliance?view=program&tab=${key}` });
  const register = (key: string, label: string, object: string) => item(key, label, 'Registers', can(`${object}.view`), { object, ...counted(object) });
  return [
    item('open', 'Open items', 'To do', true, counted()),
    register('grievances', 'Grievances', 'grievance'), register('incidents', 'Incidents', 'incident_report'), register('privacy', 'Privacy incidents', 'privacy_incident'), register('records', 'Records requests', 'records_request'),
    { key: 'disclosures', label: 'Disclosure log', group: 'Registers', show: may('disclosures'), to: '/compliance?view=disclosures' },
    item('safety', 'Safety holds', 'Protected access', manages || can('safety.lift_hold')), item('emergency-access', 'Emergency access', 'Protected access', can('phi.break_glass')),
    item('restricted-access', 'Restricted access', 'Protected access', can('privacy.grant_sensitive')), item('support-access', 'Support access', 'Protected access', manages),
    item('signals', 'Privacy signals', 'Watch', manages), item('service', 'SupportSync incidents', 'Watch', manages), item('reports', 'Compliance reports', 'Watch', manages),
    program('calendar', 'Calendar', 'Program', 'compliance_duty', manages), program('duties', 'Duties', 'Program', 'compliance_duty', manages), program('downtime', 'Downtime', 'Program', 'compliance_duty', manages),
    program('plans', 'Corrective action plans', 'Program', 'corrective_plan', true), program('audits', 'Chart audits', 'Program', 'chart_audit', true),
    program('access', 'Access reviews', 'Program', 'access_review', can('privacy.access_review')), program('auditors', 'Outside auditors', 'Program', 'access_review', can('privacy.grant_sensitive')),
    program('policies', 'Policies', 'Rules', 'policy', true), program('agreements', 'Agreements', 'Rules', 'compliance_duty', manages),
    program('holds', 'Legal holds', 'Rules', 'legal_hold', manages || can('compliance.legal_hold')), program('retention', 'Retention schedule', 'Rules', 'retention_rule', manages),
  ].filter((l) => l.show).map(({ show: _show, ...l }) => l);
}

export function ComplianceFrame({ at, actions, notice, children }: { at: string; actions?: ReactNode; notice?: ReactNode; children: ReactNode }) {
  const lists = useLists(); const navigate = useNavigate(); const bar = useContext(NameSlot); const phone = useSize() === 'phone';
  const now = lists.find((l) => l.key === at); const groups = [...new Set(lists.map((l) => l.group))];
  const open = (key: string) => { const to = lists.find((l) => l.key === key)?.to; if (to) void navigate(to); };
  return (
    <Page cards className={phone ? 'ss-list ls-led cp-page' : 'cp-page'}>
      <Head title="Compliance" tab={now?.label ?? 'Compliance'} status={phone ? undefined : <TestData />} actions={bar ? undefined : actions} stay />
      {bar && actions && createPortal(actions, bar)}
      {phone && <ViewSwitch label="List" views={lists.map((l) => ({ key: l.key, name: l.label, count: l.count || undefined, late: l.late }))} value={at} onChange={open} />}
      {notice}
      <div className="ri-layout">
        {!phone && <nav className="ri-views" aria-label="Compliance lists">
          {/* The daily lists stand open. The others are one line each, open while one of theirs is shown, so that the list stays short. */}
          {groups.map((g) => {
            const rows = lists.filter((l) => l.group === g); const fixed = g === 'To do' || g === 'Registers'; const shown = fixed || now?.group === g;
            return (
              <div key={g} className="cp-group">
                {fixed ? <b>{g}</b> : <button type="button" className="ri-view cp-fold" aria-expanded={shown} onClick={() => open(rows[0]!.key)}><span>{g}</span><Icon name={shown ? 'down' : 'right'} size={12} /></button>}
                {shown && rows.map((l) => (
                  <button key={l.key} type="button" className={`ri-view${at === l.key ? ' is-on' : ''}${l.late ? ' is-late' : ''}`} aria-current={at === l.key ? 'page' : undefined} onClick={() => open(l.key)}>
                    <span>{l.label}</span><span className="ri-count">{l.count || ''}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </nav>}
        <section className="ri-main" aria-label={now?.label}>{children}</section>
      </div>
    </Page>
  );
}
