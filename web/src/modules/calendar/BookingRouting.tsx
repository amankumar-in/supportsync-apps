// Screening: what the visitor sees next, by their answers to the questions asked before the times (Calendly routing forms).
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Card, InputNumber, Select, Space, Typography } from 'antd';
import type { Question } from './BookingPagesPage';

export type Destination = { to: 'any' } | { to: 'contact' } | { to: 'type'; appointment_type_id: string };
export interface Rule { when: Array<{ question: string; in: string[] }>; match?: 'all' | 'any'; go: Destination }
export interface Routing { rules: Rule[]; otherwise: Destination }
export interface GuestReminder { minutes: number; channel: 'email' | 'sms' }

const asValue = (d: Destination) => (d.to === 'type' ? d.appointment_type_id : d.to);
const asDestination = (v: string): Destination => (v === 'any' || v === 'contact' ? { to: v } : { to: 'type', appointment_type_id: v });

export function RoutingEditor({ value, onChange, questions, types }: { value: Routing; onChange: (r: Routing) => void; questions: Question[]; types: Array<{ value: string; label: string }> }) {
  const first = questions.filter((q) => q.before && q.label.trim() && (q.options?.length || q.type === 'checkbox'));
  if (!first.length) return null;
  const places = [{ value: 'any', label: 'All appointment types' }, ...types, { value: 'contact', label: 'Contact form' }];
  const setRule = (i: number, patch: Partial<Rule>) => onChange({ ...value, rules: value.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <div className="calf-questions">
      <Typography.Title level={5} className="ss-gap-top">Routing</Typography.Title>
      {value.rules.map((rule, i) => (
        <Card key={i} size="small" className="calf-question">
          {rule.when.map((c, k) => {
            const q = first.find((x) => x.key === c.question);
            const setWhen = (patch: Partial<typeof c>) => setRule(i, { when: rule.when.map((w, n) => (n === k ? { ...w, ...patch } : w)) });
            return (
              <div key={k} className="calf-rule-row">
                {k === 0 ? <span className="calf-rule-word">If</span> : <Select size="small" value={rule.match ?? 'all'} onChange={(match) => setRule(i, { match })} options={[{ value: 'all', label: 'and' }, { value: 'any', label: 'or' }]} aria-label="AND / OR" className="calf-rule-word" />}
                <Select value={c.question || undefined} onChange={(question) => setWhen({ question, in: [] })} options={first.map((x) => ({ value: x.key, label: x.label }))} placeholder="Question" aria-label="Question" className="calf-rule-grow" />
                <span>is</span>
                <Select mode="multiple" value={c.in} onChange={(list) => setWhen({ in: list })} options={(q?.type === 'checkbox' ? ['Yes', 'No'] : q?.options ?? []).map((o) => ({ value: o, label: o }))} placeholder="Answers" aria-label="Answers" className="calf-rule-grow" />
                <Button type="text" icon={<DeleteOutlined />} aria-label="Remove condition" onClick={() => (rule.when.length > 1 ? setRule(i, { when: rule.when.filter((_, n) => n !== k) }) : onChange({ ...value, rules: value.rules.filter((_, j) => j !== i) }))} />
              </div>
            );
          })}
          <div className="calf-rule-row"><span className="calf-rule-word">Show</span><Select value={asValue(rule.go)} onChange={(v) => setRule(i, { go: asDestination(v) })} options={places} aria-label="Show" className="calf-rule-grow" /></div>
          <Button type="link" size="small" onClick={() => setRule(i, { when: [...rule.when, { question: first[0]!.key, in: [] }] })}>Add condition</Button>
        </Card>
      ))}
      <Button icon={<PlusOutlined />} onClick={() => onChange({ ...value, rules: [...value.rules, { when: [{ question: first[0]!.key, in: [] }], match: 'all', go: { to: 'contact' } }] })}>Add rule</Button>
      <div className="calf-rule-row ss-gap-top"><span className="calf-rule-word">Otherwise</span><Select value={asValue(value.otherwise)} onChange={(v) => onChange({ ...value, otherwise: asDestination(v) })} options={places} aria-label="Otherwise show" className="calf-rule-grow" /></div>
    </div>
  );
}

const UNITS = [{ value: 1, label: 'minutes' }, { value: 60, label: 'hours' }, { value: 1440, label: 'days' }];
const unitOf = (m: number) => (m && m % 1440 === 0 ? 1440 : m && m % 60 === 0 ? 60 : 1);

export function GuestReminders({ value, onChange }: { value: GuestReminder[]; onChange: (r: GuestReminder[]) => void }) {
  const set = (i: number, patch: Partial<GuestReminder>) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Space orientation="vertical" className="ss-full">
      {value.map((r, i) => {
        const unit = unitOf(r.minutes);
        return (
          <Space key={i} wrap>
            <Select value={r.channel} onChange={(channel) => set(i, { channel })} options={[{ value: 'email', label: 'Email' }, { value: 'sms', label: 'Text message' }]} aria-label="Channel" className="calf-reminder-channel" />
            <InputNumber min={1} max={10080 / unit} value={r.minutes / unit} onChange={(n) => { if (n !== null) set(i, { minutes: Number(n) * unit }); }} aria-label="Time before" />
            <Select value={unit} onChange={(u) => set(i, { minutes: Math.min(10080, (r.minutes / unit) * u) })} options={UNITS} aria-label="Unit" className="calf-reminder-unit" />
            <span>before</span>
            <Button type="text" icon={<DeleteOutlined />} aria-label="Remove reminder" onClick={() => onChange(value.filter((_, j) => j !== i))} />
          </Space>
        );
      })}
      <Button icon={<PlusOutlined />} disabled={value.length >= 5} onClick={() => onChange([...value, { minutes: 1440, channel: 'email' }])}>Add reminder</Button>
    </Space>
  );
}
