// The Spanish side of a booking page: every sentence a visitor reads, in English on the left and Spanish on the right.
// Precedent: Shopify Translate & Adapt. Anything left empty is shown to the visitor in English.
import { Form, Input, Tag, Typography } from 'antd';
import type { Question } from './BookingPagesPage';

export interface SpanishWords { title?: string; description?: string; privacy_note?: string; confirmation_message?: string; contact_message?: string; follow_up_message?: string; no_show_message?: string; questions?: Record<string, string>; options?: Record<string, Record<string, string>>; types?: Record<string, string>; type_descriptions?: Record<string, string> }
const TEXTS = [['title', 'name', 'Page title'], ['description', 'description', 'Introduction'], ['privacy_note', 'privacy_note', 'Privacy notice'], ['confirmation_message', 'confirmation_message', 'Confirmation message'], ['contact_message', 'contact_message', 'Message after a contact request'], ['follow_up_message', 'follow_up_message', 'Follow-up email'], ['no_show_message', 'no_show_message', 'No-show email']] as const;

function Pair({ label, english, value, onChange, short }: { label: string; english: string; value: string | undefined; onChange: (v: string) => void; short?: boolean }) {
  return (
    <div className="calf-pair">
      <div><Typography.Text type="secondary">{label}</Typography.Text><p>{english}</p></div>
      <div>{short ? <Input lang="es" value={value ?? ''} maxLength={200} onChange={(e) => onChange(e.target.value)} aria-label={`${label} in Spanish: ${english}`} /> : <Input.TextArea lang="es" value={value ?? ''} maxLength={2000} autoSize={{ minRows: 1, maxRows: 6 }} onChange={(e) => onChange(e.target.value)} aria-label={`${label} in Spanish`} />}{!value?.trim() && <Tag color="warning" variant="filled">Shown in English</Tag>}</div>
    </div>
  );
}

export function BookingSpanish({ value, onChange, questions, types }: { value: SpanishWords; onChange: (v: SpanishWords) => void; questions: Question[]; types: Array<{ id: string; name: string; description?: string | null }> }) {
  const form = Form.useFormInstance(); const english = Form.useWatch([], form) as Record<string, unknown> | undefined;
  const set = (patch: Partial<SpanishWords>) => onChange({ ...value, ...patch });
  return (
    <section className="calf-spanish">
      <Typography.Title level={5}>Spanish</Typography.Title>
      {TEXTS.map(([key, field, label]) => { const text = String(english?.[field] ?? '').trim(); return text ? <Pair key={key} label={label} english={text} value={value[key]} onChange={(v) => set({ [key]: v })} /> : null; })}
      {types.map((x) => <Pair key={x.id} short label="Appointment type" english={x.name} value={value.types?.[x.id]} onChange={(v) => set({ types: { ...value.types, [x.id]: v } })} />)}
      {types.filter((x) => x.description?.trim()).map((x) => <Pair key={`${x.id}:d`} label={`${x.name}, description`} english={x.description!} value={value.type_descriptions?.[x.id]} onChange={(v) => set({ type_descriptions: { ...value.type_descriptions, [x.id]: v } })} />)}
      {questions.filter((x) => x.label.trim()).map((x) => (
        <div key={x.key}>
          <Pair short label="Question" english={x.label} value={value.questions?.[x.key]} onChange={(v) => set({ questions: { ...value.questions, [x.key]: v } })} />
          {(x.type === 'dropdown' || x.type === 'multiselect') && (x.options ?? []).map((o) => <Pair key={o} short label="Choice" english={o} value={value.options?.[x.key]?.[o]} onChange={(v) => set({ options: { ...value.options, [x.key]: { ...value.options?.[x.key], [o]: v } } })} />)}
        </div>
      ))}
    </section>
  );
}
