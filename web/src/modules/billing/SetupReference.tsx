// Look up what a national code means: payer reason codes, remark codes, claim status codes, place of service.
import { Drawer, Input, List, Segmented, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useReference } from './data';
import { Loaded, NothingHere } from './shared';

const LISTS = [
  { value: 'carc', label: 'Reason codes (CARC)' },
  { value: 'rarc', label: 'Remark codes (RARC)' },
  { value: 'claim-status', label: 'Claim status' },
  { value: 'claim-status-category', label: 'Status category' },
  { value: 'place-of-service', label: 'Place of service' },
  { value: 'provider-adjustment', label: 'Provider adjustments (PLB)' },
  { value: 'adjustment-group', label: 'Adjustment groups' },
];

export function SetupReferenceDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [list, setList] = useState('carc');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const query = useReference(list, q, open);
  return (
    <Drawer open={open} onClose={onClose} title="Code lookup" size="large" destroyOnHidden>
      <div className="bl-stack-tight">
        <div className="bl-set-scroll"><Segmented value={list} onChange={(v) => setList(String(v))} options={LISTS.map((l) => ({ value: l.value, label: l.label }))} /></div>
        <Input.Search allowClear autoFocus placeholder="Code or description" aria-label="Search codes" value={text} onChange={(e) => setText(e.target.value)} onSearch={(v) => setQ(v.trim())} />
        <Loaded query={query} rows={6}>
          {(data) => (data.codes.length ? (
            <>
              <Typography.Text type="secondary" className="bl-hint">{data.count > data.codes.length ? `Showing ${data.codes.length} of ${data.count}` : `${data.codes.length} found`}</Typography.Text>
              <List size="small" dataSource={data.codes} renderItem={(item) => <List.Item><div className="bl-set-code-row"><Tag className="bl-code">{item.code}</Tag><span>{item.description}</span></div></List.Item>} />
            </>
          ) : <NothingHere text={q ? `No codes matching “${q}”` : 'No codes'} />)}
        </Loaded>
      </div>
    </Drawer>
  );
}
