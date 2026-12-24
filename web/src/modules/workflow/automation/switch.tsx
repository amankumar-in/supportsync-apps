// Turning a rule off while runs of it wait: the person says what happens to them (CUST-131).
import { App, Form } from 'antd';
import { useState, type ReactNode } from 'react';
import { api } from '../../../lib/api';
import { count } from '../../../lib/format';
import { Choose } from '../../../ui/Choose';
import { Ask } from '../../programs/Ask';
import type { Rule } from '../types';
import { said, useRefreshAutomation } from './data';

export function useSwitchRule(): { turn: (rule: Rule, on: boolean) => Promise<void>; busy: string | null; dialog: ReactNode } {
  const { message } = App.useApp(); const refresh = useRefreshAutomation(); const [busy, setBusy] = useState<string | null>(null); const [asked, setAsked] = useState<Rule | null>(null); const call = (rule: Rule, enabled: boolean, waiting?: string) => api(`/api/automation/rules/${rule.id}/enable`, { json: { enabled, waiting } });
  const turn = async (rule: Rule, on: boolean) => { if (!on && rule.waiting) { setAsked(rule); return; } setBusy(rule.id); try { await call(rule, on); message.success(on ? 'Turned on' : 'Turned off'); await refresh(); } catch (e) { message.error(said(e)); } finally { setBusy(null); } };
  const dialog = asked && <Ask title="Turn off the rule" ok="Turn off" done="Turned off" onClose={() => setAsked(null)} initial={{ waiting: 'finish' }} run={(v) => call(asked, false, v.waiting as string)}>
    <Form.Item name="waiting" label={`${count(asked.waiting, 'run')} of this rule ${asked.waiting === 1 ? 'waits' : 'wait'}`} required><Choose options={[{ value: 'finish', label: 'Let them finish', note: 'No new runs start.' }, { value: 'pause', label: 'Pause them', note: 'They go on when the rule is on again.' }, { value: 'cancel', label: 'Cancel them', note: 'What they already did stays.' }]} /></Form.Item>
  </Ask>;
  return { turn, busy, dialog };
}
