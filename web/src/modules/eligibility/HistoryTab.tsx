// Every eligibility check the agency made, as the ordinary record list: search, filters, saved views, columns and export. Checks are only added,
// never edited, so there is no "New" here.
import { useState } from 'react';
import { Link } from 'react-router';
import type { Filter } from '../../lib/types';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { Choose } from '../../ui/Choose';
import { count } from './shared';
import type { Overview } from './types';

export type HistoryPreset = 'changes' | 'unanswered' | 'problems' | null;
const SHOW: Record<string, Filter[]> = { all: [], changes: [{ field: 'has_changes', op: 'eq', value: true }], problems: [{ field: 'status', op: 'in', value: ['inactive', 'not_found'] }], unanswered: [{ field: 'status', op: 'in', value: ['payer_unavailable', 'error', 'rejected', 'unmatched'] }] };

export function HistoryTab({ preset, memberId, counts }: { preset: HistoryPreset; memberId: string | null; counts?: Overview }) {
  const [show, setShow] = useState<string>(preset ?? 'all');
  return (
    <>
      <div className="elig-show"><Choose view label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All' }, { value: 'changes', label: 'Changed' }, { value: 'problems', label: 'Inactive' }, { value: 'unanswered', label: 'No answer' }]} />{show === 'unanswered' && counts?.unanswered_7_days ? <small>{count(counts.unanswered_7_days, 'check')} in the last 7 days</small> : null}<Link to="/o/eligibility_check">Saved views</Link></div>
      <ObjectListPage key={`${show}:${memberId ?? ''}`} object="eligibility_check" embedded noCreate onPhone={['member_id', 'status', 'run_at']} fixedFilters={[...SHOW[show]!, ...(memberId ? [{ field: 'member_id', op: 'eq' as const, value: memberId }] : [])]} />
    </>
  );
}
