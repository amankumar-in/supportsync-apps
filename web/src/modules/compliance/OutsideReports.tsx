// The reports about an incident that somebody outside the agency must get: one line each with its deadline, how it was made and the proof.
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Section, Status } from '../../ui/Page';
import { ProofLink } from '../planforms/ProofFields';
import { Due } from './CaseFacts';
import type { StepButton } from './PrivacyCase';
import type { CaseDetail } from './types';

export const reportName = (r: { to: string | null }) => r.to ?? 'Mandated report';
export function OutsideReports({ detail, step }: { detail: CaseDetail; step: StepButton }) {
  const { option } = useMeta(); const r = detail.record; const lines = detail.reports ?? []; const answer = option('mandated_answer', r.mandated_answer)?.label; const checked = (r.mandated_checked as string[] | null) ?? [];
  const decided = r.outside_report !== 'undecided' && r.mandated_report !== 'undecided';
  if (!lines.length && !answer && !decided) return null;
  return (
    <Section title="Outside reports" extra={step('outside_done')}>
      {lines.length > 0 && <ul className="cp-lines">{lines.map((x) => (
        <li key={x.key}>
          <div><b>{reportName(x)}{x.key === 'mandated' && x.to ? ' (mandated report)' : ''}</b>{x.basis && <small>{x.basis}{!x.confirmed && x.due && !x.made_at ? <> <Status tone="warn">Not confirmed</Status></> : null}</small>}
            {x.made_at ? <small>{[option('outside_method', x.method)?.label, x.person, x.reference && `Reference ${x.reference}`, x.by_name && `Recorded by ${x.by_name}`].filter(Boolean).join(', ')}</small> : x.contact && <small>{x.contact}</small>}</div>
          <div className="cp-line-end">{x.made_at ? <><Status tone={x.due && x.made_at > x.due ? 'warn' : 'good'}>{x.due && x.made_at > x.due ? 'Made late' : 'Made'} {formatDateTime(x.made_at)}</Status>{x.proof_id && <ProofLink id={x.proof_id} />}</> : !x.needed ? <Status tone="none">Not needed</Status> : x.due ? <Due on={x.due} words={formatDateTime(x.due)} /> : <Status tone="warn">To make</Status>}</div>
        </li>
      ))}</ul>}
      {!lines.length && decided && <p className="cp-quiet">No outside report was needed.</p>}
      {Boolean(r.outside_no_reason) && <div className="cp-text"><h3>Why no outside report</h3><p>{String(r.outside_no_reason)}</p></div>}
      {answer && <dl className="cp-facts"><div><dt>Reporter’s answer on a mandated report</dt><dd>{answer}</dd></div>{checked.length > 0 && <div><dt>Checked by the reporter</dt><dd>{checked.join(', ')}</dd></div>}</dl>}
    </Section>
  );
}
