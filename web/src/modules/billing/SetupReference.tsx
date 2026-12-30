// Look up what a national code means: payer reason codes, remark codes, claim status codes, place of service.
import { Drawer, Input, Select } from 'antd';
import { useEffect, useState } from 'react';
import { Icon } from '../../ui/Icon';
import { Nothing } from '../../ui/Page';
import { useReference } from './data';
import { CodeWordsList } from './SetupCodeTables';
import { Loaded } from './shared';

const LISTS = [{ value: 'carc', label: 'Reason codes (CARC)' }, { value: 'rarc', label: 'Remark codes (RARC)' }, { value: 'claim-status', label: 'Claim status' }, { value: 'claim-status-category', label: 'Claim status category' }, { value: 'place-of-service', label: 'Place of service' }, { value: 'provider-adjustment', label: 'Provider adjustments (PLB)' }, { value: 'adjustment-group', label: 'Adjustment groups' }];

export function SetupReferenceDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [list, setList] = useState('carc'); const [text, setText] = useState(''); const [q, setQ] = useState(''); useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]); const query = useReference(list, q, open);
  return (
    <Drawer open={open} onClose={onClose} title="Code lookup" size={640} rootClassName="bl-phone-drawer" destroyOnHidden>
      <div className="ss-list-toolbar"><Select className="bl-filter-wide" aria-label="List" value={list} onChange={setList} options={LISTS} /><Input allowClear autoFocus className="bl-search" prefix={<Icon name="search" />} placeholder="Code or description" aria-label="Find a code" value={text} onChange={(e) => setText(e.target.value)} /></div>
      <Loaded query={query} rows={6}>{(d) => (d.codes.length ? <><CodeWordsList codes={d.codes} />{d.count > d.codes.length && <p className="ss-quiet">The first {d.codes.length} of {d.count}. Search to find the others.</p>}</> : <Nothing title="No codes match" />)}</Loaded>
    </Drawer>
  );
}
