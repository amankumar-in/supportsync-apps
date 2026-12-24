// A record read beside its list: its name, where it stands, what is filled in and what happened last. Precedent: the preview panel of HubSpot and the split view of Salesforce.
import { Button, Skeleton } from 'antd';
import { Link } from 'react-router';
import { SYSTEM_FIELDS } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { FieldDef, ObjectDef } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { Facts, Fold, Nothing } from '../../ui/Page';
import { ActivityTimeline } from '../ActivityTimeline';
import { FieldValue, recordPath } from '../FieldValue';
import { isFilled } from '../RecordDetails';

export function Preview({ def, id, onClose }: { def: ObjectDef; id: string | null; onClose: () => void }) {
  const { data: record, isLoading, error, refetch } = useRecord(def.key, id ?? undefined);
  const facts = (record ? [...def.listColumns, ...def.fields.map((f) => f.key)] : []).filter((k, i, all) => all.indexOf(k) === i).map((k) => def.fields.find((f) => f.key === k) ?? SYSTEM_FIELDS[k]).filter((f): f is FieldDef => Boolean(f) && f!.key !== def.nameField && f!.type !== 'json' && isFilled(record!, f!));
  return (
    <section className="ls-preview">
      <header><h2>{record ? record._name || 'Untitled' : def.label}</h2>{record && <Link to={recordPath(def.key, record.id)}><Button size="small">Open</Button></Link>}<Button type="text" size="small" icon={<Icon name="close" />} aria-label="Close preview" onClick={onClose} /></header>
      {!id ? <p className="ss-quiet">Select a row to see the {def.label.toLowerCase()} here.</p>
        : isLoading ? <Skeleton active paragraph={{ rows: 8 }} />
        : error || !record ? <Nothing title={`This ${def.label.toLowerCase()} could not load`} action={<Button onClick={() => void refetch()}>Try again</Button>} />
        : <><Facts items={facts.slice(0, 14).map((f) => [f.label, <FieldValue key={f.key} field={f} record={record} compact />])} />
          {facts.length > 14 && <Fold title="More fields" summary={`${facts.length - 14}`}><Facts items={facts.slice(14).map((f) => [f.label, <FieldValue key={f.key} field={f} record={record} compact />])} /></Fold>}
          <h3>Activity</h3><ActivityTimeline object={def.key} id={record.id} canAdd={false} /></>}
    </section>
  );
}
