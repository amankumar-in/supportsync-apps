// The step on a ledger entry, wherever the ledger stands (a claim, a charge): an approved write-off is taken back with a reversing entry. The first entry stays.
import { App } from 'antd';
import { useState } from 'react';
import { useRecords } from '../../lib/records';
import { useMeta } from '../../lib/meta';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { MoreActions, Nothing, Section } from '../../ui/Page';
import { billingPost, useBillingRefresh } from './data';
import { FormDialog, LoadError, Money, money, PickTag, ReasonField, usePickLabel } from './shared';
import type { LedgerEntry } from './types';

/** Why an entry was made, in the same words wherever the ledger stands. */
export const entryReason = (t: Pick<LedgerEntry, 'write_off_reason' | 'reason_text' | 'reason_code' | 'group_code' | 'reference'>, pick: (list: string, value: unknown) => string) =>
  [t.write_off_reason ? pick('write_off_reason', t.write_off_reason) : t.reason_text ?? (t.reason_code ? `${t.group_code ? `${t.group_code}-` : ''}${t.reason_code}` : null), t.reference].filter(Boolean).map((x) => String(x).replace(/\.$/, '')).join(', ');
/** Entries as they took effect: by posting date, then by the moment they were made or approved. */
export const inOrder = (entries: LedgerEntry[]) => { const at = (e: LedgerEntry) => `${String(e.posted_on).slice(0, 10)}|${String((e as { approved_at?: string }).approved_at ?? e.created_at ?? '')}|${e.number}`; return [...entries].sort((a, b) => at(a).localeCompare(at(b))); };

export function useReverseWriteOff(entries: LedgerEntry[]) {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const [asked, setAsked] = useState<LedgerEntry | null>(null);
  const undone = new Set(entries.filter((e) => e.reverses_id && e.status === 'posted').map((e) => e.reverses_id));
  const may = (e: LedgerEntry) => can('billing.write_off') && e.type === 'write_off' && e.status === 'posted' && !e.reverses_id && !undone.has(e.id);
  return {
    any: entries.some(may),
    menu: (e: LedgerEntry) => may(e) && <MoreActions label={`More actions for entry ${e.number}`} items={[{ key: 'r', label: 'Reverse write-off', onClick: () => setAsked(e) }]} />,
    dialog: asked && <FormDialog<{ reason: string }> title={`Reverse write-off ${asked.number}?`} ok="Reverse write-off" about={`${money(asked.amount)} is owed again from today, and the follow-up item it closed opens again.`} onClose={() => setAsked(null)} onSave={async (v) => { await billingPost(`/write-offs/${asked.id}/reverse`, { reason: v.reason.trim() }); refresh(); message.success('Write-off reversed'); }}><ReasonField /></FormDialog>,
  };
}

/** The ledger of one charge. */
export function ChargeLedger({ chargeId }: { chargeId: string }) {
  const { can } = useMeta(); const pick = usePickLabel(); const q = useRecords('billing_transaction', { filters: [{ field: 'service_line_id', op: 'eq', value: chargeId }], sort: [{ field: 'posted_on', dir: 'asc' }, { field: 'number', dir: 'asc' }], pageSize: 200 }, can('billing_transaction.view'));
  const entries = inOrder((q.data?.records ?? []) as LedgerEntry[]); const reverse = useReverseWriteOff(entries);
  if (!can('billing_transaction.view')) return null;
  return (
    <Section title="Ledger" count={q.data?.total}>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : <DataTable<LedgerEntry> opens={null} size="small" rowKey="id" loading={q.isLoading} dataSource={entries} pagination={false} scroll={{ x: 'max-content' }} cards={['Date', 'Amount']} locale={{ emptyText: <Nothing title="No ledger entries" /> }} columns={[
        { title: 'Entry', key: 't', render: (_, t) => <><b>{pick('billing_tx_type', t.type)}</b>{t.status !== 'posted' && <> <PickTag list="billing_tx_status" value={t.status} /></>}</> }, { title: 'Number', dataIndex: 'number', key: 'n' }, { title: 'Date', key: 'd', render: (_, t) => formatDate(t.posted_on) },
        { title: 'Reason', key: 'r', render: (_, t) => entryReason(t, pick) || 'None' }, { title: 'Amount', key: 'a', align: 'right', render: (_, t) => <Money value={t.amount} strong /> },
        ...(reverse.any ? [{ title: '', key: 'm', render: (_: unknown, t: LedgerEntry) => reverse.menu(t) }] : []),
      ]} />}
      {reverse.dialog}
    </Section>
  );
}
