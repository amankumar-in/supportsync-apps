import { Select } from 'antd';
import { Status as Tag } from '../../ui/Page';
import { toneOf } from '../../ui/tone';

const STAGE: Record<string, [string, string | undefined]> = { planned: ['Planned', undefined], inventory: ['Inventory', 'blue'], mapping: ['Mapping', 'blue'], rehearsal: ['Trial run', 'blue'], reconciling: ['Reconciling', 'gold'], signed_off: ['Signed off', 'green'], cut_over: ['Cut over', 'green'], closed: ['Closed', undefined] };
export const StageTag = ({ stage }: { stage: string }) => <Tag tone={toneOf(STAGE[stage]?.[1])}>{STAGE[stage]?.[0] ?? stage}</Tag>;
const ZONES = [['America/Los_Angeles', 'Pacific Time'], ['America/Denver', 'Mountain Time'], ['America/Phoenix', 'Mountain Time (Arizona)'], ['America/Chicago', 'Central Time'], ['America/New_York', 'Eastern Time'], ['America/Anchorage', 'Alaska Time'], ['Pacific/Honolulu', 'Hawaii Time'], ['UTC', 'UTC']] as const;
export const zoneLabel = (z: string) => ZONES.find(([v]) => v === z)?.[1] ?? z.replace(/_/g, ' ');
export const ZoneSelect = ({ value, onChange }: { value?: string; onChange?: (v: string) => void }) => <Select value={value} onChange={onChange} options={ZONES.map(([v, label]) => ({ value: v, label }))} />;
export { Section } from '../../ui/Page';
/** Shown only when the move happens in waves. */
export const WaveSelect = ({ waves, value, onChange }: { waves: Array<{ id: string; name: string }>; value: string | null; onChange: (v: string | null) => void }) => (waves.length ? <Select className="im-match" aria-label="Wave" value={value ?? ''} onChange={(v) => onChange(v || null)} options={[{ value: '', label: 'Whole migration' }, ...waves.map((w) => ({ value: w.id, label: w.name }))]} /> : null);
