// Members and their cases are the same people seen two ways: one row per person, or one row per case. One page, one address (/o/member, ?by=case), one choice on top of the filters of both.
// What was searched, filtered and sorted goes along where both lists know it; what only one of them knows is named when it is left behind.
import { App } from 'antd';
import { useLocation, useNavigate } from 'react-router';
import { useMeta } from '../../lib/meta';
import type { Filter } from '../../lib/types';
import { Choose } from '../../ui/Choose';
import './list-look';
import { usePlans } from './list-look';

/** Fields that mean the same in both lists: the member's, the case's. */
const SAME: Array<[string, string]> = [
  ...['care_manager_id', 'backup_care_manager_id', 'cared_by', 'owner_id', 'site_id', 'contact_overdue_days', 'attempts_by_method', 'created_at', 'created_by', 'updated_at', 'updated_by'].map((k): [string, string] => [k, k]),
  ['spoken_language', 'member_language'], ['case_stages', 'stage'], ['primary_payer', 'payer_id'],
];
/** Views that both lists have. */
const VIEWS = ['all', 'mine', 'team', 'recent', 'late', 'not_reached'];

export function MemberListSwitch() {
  const { object, can } = useMeta(); const navigate = useNavigate(); const { search, state } = useLocation(); const { message } = App.useApp(); const plans = usePlans(); const member = object('member'); const episode = object('episode');
  if (!member || !episode || !can('member.view') || !can('episode.view')) return null;
  const now = new URLSearchParams(search); const byCase = now.get('by') === 'case';
  const go = (to: 'member' | 'episode') => {
    const toCase = to === 'episode'; const key = (k: string) => SAME.find((p) => p[toCase ? 0 : 1] === k)?.[toCase ? 1 : 0]; const from = toCase ? member : episode; const lost: string[] = [];
    const over = (f: Filter): Filter[] => {
      const field = key(f.field); const all = f.value === undefined ? [] : [f.value].flat().map(String);
      // A stage is a word on the member and a value on the case; a plan is a name there and a record here.
      const value = f.field === 'case_stages' ? all.map((v) => v.toLowerCase()) : f.field === 'stage' ? all.slice(0, 1).map((v) => v.replace(/^./, (c) => c.toUpperCase())) : f.field === 'primary_payer' ? plans.filter((p) => all.includes(String(p._name))).map((p) => p.id) : f.field === 'payer_id' ? plans.filter((p) => all.includes(p.id)).map((p) => String(p._name)) : null;
      if (!field || (value && !value.length) || (f.field === 'stage' && all.length > 1)) { lost.push(from.fields.find((x) => x.key === f.field)?.label ?? 'one filter'); return []; }
      return [value === null ? { ...f, field } : f.field === 'case_stages' ? { field, op: 'in', value } : f.field === 'stage' ? { field, op: 'contains', value: value[0] } : { field, op: 'in', value }];
    };
    const next = new URLSearchParams(); if (toCase) next.set('by', 'case'); const view = now.get('view'); if (view && VIEWS.includes(view)) next.set('view', view);
    const left = (state as { left?: { q?: string; filters?: Filter[] } } | null)?.left; let kept = left?.filters?.flatMap(over) ?? [];
    try {
      const list = JSON.parse(now.get('list') ?? 'null') as { f?: Array<[string, Filter['op'], unknown]>; m?: string; s?: Array<[string, string]>; g?: string } | null;
      if (list) {
        const f = list.f?.map(([field, op, value]) => ({ field, op, value })).flatMap(over); const s = list.s?.flatMap(([k, d]) => (key(k) ? [[key(k)!, d]] : [])); const g = list.g && key(list.g);
        // Any of several, of which one is not known here, would let everybody in: then none of them goes along.
        const any = list.m === 'or'; if (any && lost.length) kept = []; const own = any && lost.length ? undefined : f;
        const same = { ...(own ? { f: own.filter((x) => x.field !== 'payer_id').map((x) => [x.field, x.op, x.value]) } : {}), ...(any && own ? { m: 'or' } : {}), ...(s?.length ? { s } : {}), ...(g ? { g } : {}) };
        kept = [...kept, ...(own ?? []).filter((x) => x.field === 'payer_id')]; if (Object.keys(same).length) next.set('list', JSON.stringify(same));
      }
    } catch { /* An address that somebody cut: the list starts plain. */ }
    if (lost.length) void message.info(`Not used here: ${[...new Set(lost)].join(', ')}`);
    void navigate(`/o/member${next.size ? `?${next.toString()}` : ''}`, { state: left?.q || kept.length ? { left: { q: left?.q, filters: kept } } : undefined });
  };
  return <Choose view label="One row for each" value={byCase ? 'episode' : 'member'} onChange={(v) => go(v as 'member' | 'episode')} options={[{ value: 'member', label: 'By person' }, { value: 'episode', label: 'By case' }]} />;
}
