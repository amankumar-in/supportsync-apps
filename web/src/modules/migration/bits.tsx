import { Select } from 'antd';
import { Status as Tag } from '../../ui/Page';
import { toneOf } from '../../ui/tone';

/** The name of a stage is the agency's; its color says how far the work is. */
const STAGE_TONE: Record<string, string | undefined> = { planned: undefined, reconciling: 'gold', signed_off: 'green', cut_over: 'green', closed: undefined };
export const StageTag = ({ stage, label }: { stage: string; label: string }) => <Tag tone={toneOf(stage in STAGE_TONE ? STAGE_TONE[stage] : 'blue')}>{label}</Tag>;
const ZONES = [['America/Los_Angeles', 'Pacific Time'], ['America/Denver', 'Mountain Time'], ['America/Phoenix', 'Mountain Time (Arizona)'], ['America/Chicago', 'Central Time'], ['America/New_York', 'Eastern Time'], ['America/Anchorage', 'Alaska Time'], ['Pacific/Honolulu', 'Hawaii Time'], ['UTC', 'UTC']] as const;
export const zoneLabel = (z: string) => ZONES.find(([v]) => v === z)?.[1] ?? z.replace(/_/g, ' ');
export const ZoneSelect = ({ value, onChange }: { value?: string; onChange?: (v: string) => void }) => <Select value={value} onChange={onChange} options={ZONES.map(([v, label]) => ({ value: v, label }))} />;
export { Section } from '../../ui/Page';
/** Shown only when the move happens in waves. */
export const WaveSelect = ({ waves, value, onChange }: { waves: Array<{ id: string; name: string }>; value: string | null; onChange: (v: string | null) => void }) => (waves.length ? <Select className="im-match" aria-label="Wave" value={value ?? ''} onChange={(v) => onChange(v || null)} options={[{ value: '', label: 'Whole migration' }, ...waves.map((w) => ({ value: w.id, label: w.name }))]} /> : null);
