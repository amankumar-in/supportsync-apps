// Appointment statuses the agency's way: its own names and colors, statuses of its own on top of the fixed ones, and which
// status each step may start from.
import { PlusOutlined } from '@ant-design/icons';
import { Button, Input, Select, Space, Switch, Tag } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import type { AgencySchedulingSettings, AgencyStatus } from '../types';
import { Row, SaveOnBlurInput, Section } from './common';

const BASES = ['scheduled', 'confirmed', 'checked_in', 'in_session', 'completed', 'no_show'];
const STEPS: Array<{ key: string; label: string; from: string[] }> = [
  { key: 'check_in', label: 'Check in', from: ['scheduled', 'confirmed'] }, { key: 'start', label: 'Start session', from: ['scheduled', 'confirmed', 'checked_in'] },
  { key: 'complete', label: 'Complete', from: ['scheduled', 'confirmed', 'checked_in', 'in_session'] }, { key: 'no_show', label: 'No-show', from: ['scheduled', 'confirmed'] },
];
const COLORS = ['blue', 'cyan', 'geekblue', 'purple', 'green', 'gold', 'orange', 'red', 'magenta', 'default'];

export function StatusRules({ settings, save }: { settings: AgencySchedulingSettings; save: (patch: Partial<AgencySchedulingSettings>) => Promise<void> }) {
  const { picklist: listOf, refresh } = useMeta();
  const picklist = listOf('appointment_status')?.options ?? [];
  const own = settings.agency_statuses ?? [];
  const rename = async (value: string, patch: { label?: string; color?: string }) => {
    await save({ status_labels: picklist.map((o) => ({ value: o.value, label: o.value === value && patch.label ? patch.label : o.label, color: o.value === value && patch.color ? patch.color : o.color ?? null })) });
    void refresh();
  };
  const change = (i: number, patch: Partial<AgencyStatus>) => void save({ agency_statuses: own.map((s, n) => (n === i ? { ...s, ...patch } : s)) });
  const label = (value: string) => picklist.find((o) => o.value === value)?.label ?? value;
  const colorSelect = (value: string | null | undefined, onChange: (c: string) => void, what: string) => (
    <Select className="cals-status-color" aria-label={`Color of ${what}`} value={value && COLORS.includes(value) ? value : 'default'} onChange={onChange} options={COLORS.map((c) => ({ value: c, label: <Tag color={c === 'default' ? undefined : c}>{c === 'default' ? 'Gray' : c === 'geekblue' ? 'Indigo' : c[0]!.toUpperCase() + c.slice(1)}</Tag> }))} />
  );
  return (
    <Section title="Appointment statuses">
      <Row label="Status names" top stack>
        <div className="cals-statuses">{picklist.map((o) => (
          <Space.Compact key={o.value} className="ss-full"><SaveOnBlurInput label={`Name of ${o.label}`} required maxLength={60} value={o.label} onSave={(t) => void rename(o.value, { label: t })} />{colorSelect(o.color, (c) => void rename(o.value, { color: c }), o.label)}</Space.Compact>
        ))}</div>
      </Row>
      <Row label="Agency statuses" help="Each custom status behaves like its base status in steps, reports, and billing." top stack>
        <div className="cals-own-statuses">
          {own.map((s, i) => (
            <div key={s.key} className="cals-own-status">
              <SaveOnBlurInput label="Status name" required maxLength={60} value={s.label} onSave={(t) => change(i, { label: t })} />
              <Select aria-label={`${s.label} counts as`} value={s.base} onChange={(base) => change(i, { base })} options={BASES.map((b) => ({ value: b, label: `Counts as ${label(b)}` }))} />
              {colorSelect(s.color, (color) => change(i, { color }), s.label)}
              <Switch checked={s.active} checkedChildren="On" unCheckedChildren="Off" aria-label={`Use ${s.label}`} onChange={(active) => change(i, { active })} />
            </div>
          ))}
          <AddStatus onAdd={(name) => void save({ agency_statuses: [...own, { label: name, base: 'checked_in', color: 'default', active: true } as AgencyStatus] })} />
        </div>
      </Row>
      {STEPS.map((step) => (
        <Row key={step.key} label={`${step.label} from`} htmlFor={`st-${step.key}`}>
          <Select id={`st-${step.key}`} mode="multiple" className="ss-full" value={settings.status_rules?.[step.key] ?? step.from} onChange={(v) => { if (v.length) void save({ status_rules: { ...(settings.status_rules ?? {}), [step.key]: v } }); }} options={step.from.map((s) => ({ value: s, label: label(s) }))} />
        </Row>
      ))}
    </Section>
  );
}

function AddStatus({ onAdd }: { onAdd: (name: string) => void }) {
  const [name, setName] = useState('');
  const add = () => { if (name.trim()) { onAdd(name.trim()); setName(''); } };
  return <Space.Compact className="ss-full"><Input aria-label="New status" placeholder="New status" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onPressEnter={add} /><Button icon={<PlusOutlined />} disabled={!name.trim()} onClick={add}>Add</Button></Space.Compact>;
}
