// The photo beside the values read from it. A value is saved only when the person ticks it, or types it.
import { RotateRightOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Image, Input, Segmented, Select, Spin, Tag, Typography } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { usePhoto, type ScanView, type Side, type ValueRow } from './data';

export interface Accepted { [field: string]: { on: boolean; value: string | null } }
const DATES = ['effective_date', 'date_of_birth'];
const shown = (row: ValueRow, value: string | null, label: string | null) => (value === null ? '—' : row.field === 'payer_id' ? label ?? '—' : DATES.includes(row.field) ? formatDate(value) : value);
const same = (a: string | null, b: string | null) => (a ?? '').trim().toLowerCase().replace(/[\s-]/g, '') === (b ?? '').trim().toLowerCase().replace(/[\s-]/g, '');

function Photo({ scan }: { scan: ScanView }) {
  const [side, setSide] = useState<Side>('front');
  const [turn, setTurn] = useState(0);
  const { url, failed } = usePhoto(`/api/cards/scans/${scan.id}/${side}`);
  return (
    <div className="cs-photo">
      <div className="cs-photo-bar">
        {scan.has_back ? <Segmented size="small" value={side} onChange={(v) => { setSide(v as Side); setTurn(0); }} options={[{ value: 'front', label: 'Front' }, { value: 'back', label: 'Back' }]} /> : <span />}
        <Button size="small" type="text" icon={<RotateRightOutlined />} aria-label="Rotate photo" onClick={() => setTurn((t) => (t + 90) % 360)} />
      </div>
      <div className={`cs-photo-view cs-turn-${turn}`}>
        {url ? <Image src={url} alt={`${side === 'front' ? 'Front' : 'Back'} of card`} /> : failed ? <Alert type="error" showIcon title="Photo could not be loaded." /> : <Spin />}
      </div>
    </div>
  );
}

export function ReviewCard({ scan, coverageId, onCoverage, accepted, onAccept, errors, currentOf }: {
  scan: ScanView; coverageId: string | null; onCoverage: (id: string | null) => void; accepted: Accepted; onAccept: (field: string, next: { on: boolean; value: string | null }) => void; errors: Record<string, string>;
  currentOf: (row: ValueRow) => { value: string | null; label: string | null };
}) {
  return (
    <div className="cs-review">
      <Photo scan={scan} />
      <div className="cs-values">
        {scan.note && <Alert type="info" className="ss-gap-bottom" title={`Note with the photo: ${scan.note}`} />}
        {scan.problem && <Alert type="warning" showIcon className="ss-gap-bottom" title={scan.problem} />}
        {scan.warnings.map((w) => <Alert key={w} type="warning" showIcon className="ss-gap-bottom" title={w} />)}
        {scan.kind === 'insurance' && scan.member && (
          <label className="cs-target l-grid l-g4 l-mb12"><span>Save to</span>
            <Select className="ss-full" value={coverageId ?? 'new'} onChange={(v: string) => onCoverage(v === 'new' ? null : v)} options={[...scan.coverages.map((c) => ({ value: c.id, label: c.label })), { value: 'new', label: 'New coverage' }]} />
          </label>
        )}
        <div className="cs-rows l-grid" role="table" aria-label="Values on the card">
          <div className="cs-row cs-row-head" role="row"><span role="columnheader">Use</span><span role="columnheader">On the card</span><span role="columnheader">On file</span></div>
          {scan.values.map((row) => {
            const a = accepted[row.field] ?? { on: false, value: row.read };
            const current = currentOf(row); const already = same(a.value, current.value) && a.value !== null;
            const set = (value: string | null | undefined) => onAccept(row.field, { on: Boolean(value), value: value ?? null });
            return (
              <div key={row.field} className={`cs-row${already ? ' is-same' : ''}`} role="row">
                <span role="cell"><Checkbox checked={a.on && !already} disabled={already || !a.value} onChange={(e) => onAccept(row.field, { on: e.target.checked, value: a.value })} aria-label={`Use ${row.label.toLowerCase()}`} /></span>
                <div role="cell" className="cs-value l-grid l-g4 l-min0">
                  <span className="cs-value-label">{row.label} {row.confidence === 'check' && a.value === row.read && <Tag color="orange" variant="filled">Check</Tag>}</span>
                  {row.field === 'payer_id' ? <LookupInput object="payer" value={a.value ?? undefined} initialLabel={a.value === row.read ? row.read_label ?? undefined : undefined} onChange={set} placeholder="Select payer" />
                    : DATES.includes(row.field) ? <DateInput value={a.value ?? undefined} onChange={set} />
                      : <Input value={a.value ?? ''} onChange={(e) => set(e.target.value || null)} maxLength={200} aria-label={row.label} status={errors[row.field] ? 'error' : undefined} />}
                  {errors[row.field] && <Typography.Text type="danger" className="l-small">{errors[row.field]}</Typography.Text>}
                </div>
                <span role="cell" className="l-any">{already ? <Tag variant="filled">Same</Tag> : shown(row, current.value, current.label)}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
