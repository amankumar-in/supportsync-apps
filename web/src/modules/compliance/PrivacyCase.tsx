// What a privacy incident has beyond the other registers: who must be told and by when, what was done to contain it, and the evidence that was kept.
// Precedent: the privacy case in RLDatix and Symplr, where every notice is a line with its deadline, its recipient's contact and its proof.
import { App, Button } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError, download } from '../../lib/api';
import { formatDate, formatDateTime, formatIp } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { ObjectDef } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { ListNames } from '../../platform/ListInput';
import { Section, Status } from '../../ui/Page';
import { ProofLink } from '../planforms/ProofFields';
import { CaseFacts, Due, FactSection } from './CaseFacts';
import type { CaseDetail, Evidence, OutsideNotice } from './types';

export type StepButton = (key: string, label?: string, initial?: Record<string, unknown>) => ReactNode;
export const noticeName = (n: OutsideNotice, label: string | undefined) => (n.name && ['plan', 'owner', 'state', 'other'].includes(n.to) ? n.name : label ?? n.to);
const Contact = ({ of }: { of: NonNullable<OutsideNotice['contact']> }) => <span className="cp-contact">{of.map((c) => <span key={c.label}>{c.label} {c.href ? <a href={c.href} target={c.href.startsWith('http') ? '_blank' : undefined} rel="noreferrer">{c.value}</a> : c.value}</span>)}</span>;

/** Everybody who must hear of the incident, one line each: the members together, then each recipient outside. */
export function NoticeLines({ detail, step, toMembers }: { detail: CaseDetail; step: StepButton; toMembers: () => void }) {
  const { option } = useMeta(); const r = detail.record; const lines = detail.outside ?? []; const people = detail.affected ?? []; const sent = people.filter((a) => a.sent_on).length; const told = r.decision === 'breach';
  if (!lines.length && !told) return null;
  return (
    <Section title="Notices" extra={step('outside', 'Record another notice', { line: 'other' })}>
      <ul className="cp-lines">
        {told && <li><div><b>{people.length === 1 ? '1 member' : `${people.length} members`}</b><small>First-class mail, or email when the member agreed to it (45 CFR 164.404(d))</small></div>
          <div className="cp-line-end">{sent === people.length && people.length > 0 ? <Status tone="good">All sent</Status> : <><span>{sent} of {people.length} sent</span><Due on={r.notice_due as string | null} /></>}<Button size="small" onClick={toMembers}>{sent === people.length ? 'See notices' : 'Record notices'}</Button></div></li>}
        {lines.map((n) => (
          <li key={n.key}>
            <div><b>{noticeName(n, option('privacy_notice_to', n.to)?.label)}</b>{n.basis && <small>{n.basis}{n.confirmed === false && n.required && !n.sent_on ? <> <Status tone="warn">Not confirmed</Status></> : null}</small>}
              {n.sent_on ? <small>{[option('outside_method', n.method)?.label, n.reference, n.by_name].filter(Boolean).join(', ')}</small> : (n.contact?.length ?? 0) > 0 && <Contact of={n.contact!} />}</div>
            <div className="cp-line-end">{n.sent_on ? <><Status tone="good">Sent {n.sent_at ? formatDateTime(n.sent_at) : formatDate(n.sent_on)}</Status>{n.document_id && <ProofLink id={n.document_id} />}</> : <>{n.due ? <Due on={n.due} words={n.at ? formatDateTime(n.at) : undefined} /> : !n.required && <span className="cp-quiet">No deadline on file</span>}{step('outside', 'Record notice', { line: n.key })}</>}</div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

interface Seen { at: string; ip: string | null; facts: Array<{ name: string; value: string | number }> }
export function PrivacyFacts({ detail, def, step, toMembers }: { detail: CaseDetail; def: ObjectDef; step: StepButton; toMembers: () => void }) {
  const r = detail.record; const of = { def, record: r }; const { option } = useMeta(); const actions = (r.containment_actions as Array<{ at: string; kind: string; note: string | null; by_name: string }> | null) ?? []; const seen = (r.rule_facts as { seen?: Seen[] } | null)?.seen ?? [];
  const linked: Array<[string, string, string]> = [['Disclosures', 'disclosure_ids', 'disclosure'], ['Documents', 'document_ids', 'document'], ['Related incidents', 'related_ids', 'privacy_incident']];
  const containing = <>{step('containment', 'Add action')}{step('sessions', 'End sessions')}{step('integration', 'Turn off app')}</>;
  return (
    <>
      <NoticeLines detail={detail} step={step} toMembers={toMembers} />
      <FactSection title="Report" {...of} more={[(detail.plans?.length ?? 0) > 0 && ['Health plans involved', detail.plans!.join(', ')]]} fields={['occurred_on', 'discovered_at', 'attempts', 'attempts_until', 'phi_involved', 'part2', 'california', 'subject_user_id', 'vendor_id', 'vendor_discovered_on', 'data_owner_id', 'device', 'reported_from', 'reporter_member_id', 'reporter_name', 'report_method', 'reported_at', 'what_happened', 'done_so_far', 'false_alarm_reason']} />
      {seen.length > 0 && <Section title="Finding"><CaseFacts {...of} fields={['rule_name']} /><ul className="cp-lines">{[...seen].reverse().slice(0, 10).map((s) => <li key={s.at}><div><b>{formatDateTime(s.at)}</b><small>{[...s.facts.map((f) => `${f.name}: ${f.value}`), s.ip && `IP address ${formatIp(s.ip) ?? s.ip}`].filter(Boolean).join(', ')}</small></div></li>)}</ul></Section>}
      {r.stage !== 'reported' && (actions.length > 0 || r.containment || detail.manages) && r.category !== 'attempt_no_access' && (
        <Section title="Containment" extra={<div className="cp-extra">{containing}</div>}>
          <CaseFacts {...of} fields={['contained_on', 'containment']} />
          {actions.length > 0 ? <ul className="cp-lines">{actions.map((a, i) => <li key={i}><div><b>{option('containment_action', a.kind)?.label ?? a.kind}</b>{a.note && <small>{a.note}</small>}</div><div className="cp-line-end cp-quiet">{formatDateTime(a.at)}, {a.by_name}</div></li>)}</ul> : !r.containment && <p className="cp-quiet">Nothing recorded yet</p>}
        </Section>
      )}
      <FactSection title="Risk assessment" {...of} fields={['risk_information_level', 'risk_recipient_level', 'risk_acquired_level', 'risk_mitigation_level', 'risk_information', 'risk_recipient', 'risk_acquired', 'risk_mitigation']} />
      <FactSection title="Breach decision" {...of} fields={['decision', 'decision_exception', 'decided_by', 'decided_at', 'decision_reason']} />
      <FactSection title="Law enforcement delay" extra={step('delay_end', 'End delay')} {...of} fields={['delay_until', 'delay_basis', 'delay_official', 'delay_form', 'delay_stated_on', 'delay_document_id']} />
      <FactSection title="Post-incident review" {...of} fields={['reviewed_on', 'timeline', 'root_cause', 'fixes', 'tests_added', 'lessons']} />
      {linked.some(([, k]) => ((r[k] as string[] | null) ?? []).length > 0) && <Section title="Linked records" extra={step('link', 'Change')}><dl className="cp-facts">{linked.filter(([, k]) => ((r[k] as string[] | null) ?? []).length > 0).map(([label, k, list]) => <div key={k}><dt>{label}</dt><dd>{list === 'privacy_incident' ? <ul className="cp-links">{(r[k] as string[]).map((id) => <li key={id}><Link to={`/compliance/privacy/${id}`}><ListNames listOf={list} value={[id]} /></Link></li>)}</ul> : <ListNames listOf={list} value={r[k]} />}</dd></div>)}</dl></Section>}
    </>
  );
}

export function EvidenceList({ detail, step }: { detail: CaseDetail; step: StepButton }) {
  const { message } = App.useApp(); const id = detail.record.id;
  const get = (e: Evidence) => void download(`/api/compliance/privacy/${id}/evidence/${e.id}`, {}).catch((x: unknown) => message.error(x instanceof ApiError ? x.message : 'The download failed. Try again.'));
  return (
    <Section title="Evidence" count={detail.evidence?.length ?? 0} extra={step('evidence')}>
      <DataTable<Evidence> rowKey="id" dataSource={detail.evidence ?? []} opens={null} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No evidence kept yet' }} cards={['Period', 'Kept']} columns={[
        { title: 'Reason', dataIndex: 'why', render: (v: string) => <strong>{v}</strong> },
        { title: 'Period', render: (_, e) => (e.from_at && e.to_at ? `${formatDate(e.from_at)} to ${formatDate(new Date(Date.parse(e.to_at) - 1000).toISOString())}` : '') },
        { title: 'Kept', render: (_, e) => <>{e.events} audit {e.events === 1 ? 'entry' : 'entries'}, {e.versions} {e.versions === 1 ? 'record' : 'records'}{e.cut && <> <Status tone="warn">Showing newest 5,000 only</Status></>}</> },
        { title: 'Taken', render: (_, e) => `${formatDateTime(e.taken_at)}, ${e.taken_by_name}` },
        { title: 'Fingerprint', render: (_, e) => <code className="l-small">{e.sha256.slice(0, 16)}</code> },
        { title: '', width: 110, render: (_, e) => <Button size="small" onClick={() => get(e)}>Download</Button> },
      ]} />
    </Section>
  );
}
