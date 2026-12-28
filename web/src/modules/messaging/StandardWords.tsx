// The words SupportSync uses for one appointment message while the agency has no wording of its own.
import { Button, Drawer, Radio, Tabs } from 'antd';
import { Section } from '../../ui/Page';
import type { MergeField } from './data';
import type { FormStart } from './TemplateForm';
import type { Overview, TemplateRow } from './templates';
import { Letter, ShownWords } from './Words';

export interface Automatic { key: string; used_for: string; label: string; channel: 'sms' | 'email' | 'push'; own: TemplateRow | null; words: Overview['standard'][number] | null }

export function StandardWords({ of: a, all, onChannel, fields, onClose, onOwn }: { of: Automatic; /** The same message on every channel it goes by. */ all: Automatic[]; onChannel: (a: Automatic) => void; fields: MergeField[]; onClose: () => void; onOwn?: (start: FormStart) => void }) {
  const w = a.words!; const word = (c: Automatic) => (c.channel === 'sms' ? 'Text' : 'Email'); const name = `${a.label} (${word(a).toLowerCase()})`;
  const shown = (lang: 'en' | 'es') => (a.channel === 'email' ? <Letter channel="email" subject={<ShownWords text={w[lang].subject} fields={fields} />}><ShownWords text={w[lang].email} fields={fields} /></Letter> : <>
    <Section title="To members who agreed to details by text"><Letter channel="sms"><ShownWords text={w[lang].sms} fields={fields} /></Letter></Section>
    <Section title="To everyone else"><Letter channel="sms"><ShownWords text={w[lang].plain} fields={fields} /></Letter></Section>
  </>);
  return (
    <Drawer open title={all.length > 1 ? a.label : name} size={640} onClose={onClose} footer={<div className="ss-drawer-footer l-flex l-g8 l-end"><Button onClick={onClose}>Close</Button>{onOwn && <Button type="primary" onClick={() => onOwn({ values: { name, channel: a.channel, purpose: 'operational', used_for: a.used_for, folder: 'appointments', subject: a.channel === 'email' ? w.en.subject : undefined, body: a.channel === 'email' ? w.en.email : w.en.sms } })}>Write your own wording</Button>}</div>}>
      {all.length > 1 && <Radio.Group className="ss-states" aria-label="Channel" value={a.key} onChange={(e) => onChannel(all.find((c) => c.key === e.target.value)!)}>{all.map((c) => <Radio.Button key={c.key} value={c.key}>{word(c)}</Radio.Button>)}</Radio.Group>}
      <Tabs items={[{ key: 'en', label: 'English', children: shown('en') }, { key: 'es', label: 'Spanish', children: shown('es') }]} />
    </Drawer>
  );
}
