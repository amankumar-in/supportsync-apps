// On every record page: the buttons that automation rules add to its record type.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../../ui/Icon';
import { act } from '../../cards/data';

export function useRuleButtons(object: string, enabled = true) {
  const { can } = useMeta();
  return useQuery({ queryKey: ['automation', 'buttons', object], enabled: enabled && can(`${object}.edit`), staleTime: 10 * 60_000, queryFn: () => act<{ buttons: Array<{ rule_id: string; label: string }> }>('list_rule_buttons', { object }).then((r) => r.buttons) });
}

export function RuleButtons({ object, recordId }: { object: string; recordId: string }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const [busy, setBusy] = useState(false);
  const all = useRuleButtons(object).data ?? []; if (!all.length) return null;
  const press = (b: { rule_id: string; label: string }) => modal.confirm({ title: `${b.label}?`, okText: b.label, content: 'An automation rule of your agency runs on this record.', onOk: async () => {
    setBusy(true); try { const r = await act<{ problem: string | null; deleted: boolean }>('press_rule_button', { rule_id: b.rule_id, record_id: recordId }); if (r.problem) message.warning(r.problem, 6); else message.success('Done'); if (r.deleted) navigate(`/o/${object}`); await client.invalidateQueries(); } catch (e) { message.error(e instanceof Error ? e.message : 'This could not be done. Try again.'); } finally { setBusy(false); }
  } });
  return all.length === 1 ? <Button loading={busy} onClick={() => press(all[0]!)}>{all[0]!.label}</Button> : <Dropdown trigger={['click']} menu={{ items: all.map((b) => ({ key: b.rule_id, label: b.label, onClick: () => press(b) })) }}><Button loading={busy}>Run a rule <Icon name="down" size={12} /></Button></Dropdown>;
}
