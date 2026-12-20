// Look up what a national code means: payer reason codes, remark codes, claim status codes, place of service.
import { Drawer, Input, List, Segmented, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useReference } from './data';
import { Loaded, NothingHere } from './shared';

const LISTS = [
  { value: 'carc', label: 'Reason codes', about: 'Claim adjustment reason codes (CARC): why a payer paid less than billed.' },
  { value: 'rarc', label: 'Remark codes', about: 'Remittance advice remark codes (RARC): extra detail a payer adds to a reason code.' },
  { value: 'claim-status', label: 'Claim status', about: 'Status codes payers send when they acknowledge or reject a claim.' },
  { value: 'claim-status-category', label: 'Status category', about: 'The broad result of an acknowledgment, for example A2 accepted or A7 rejected.' },
  { value: 'place-of-service', label: 'Place of service', about: 'Where the service took place.' },
  { value: 'provider-adjustment', label: 'Provider adjustments', about: 'Reasons for money added or taken at the level of the whole payment (PLB), such as interest or a recoupment.' },
  { value: 'adjustment-group', label: 'Groups', about: 'Who bears an adjustment: the provider (CO), the member (PR) or another party.' },
];

export function SetupReferenceDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [list, setList] = useState('carc');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const query = useReference(list, q, open);
  const about = LISTS.find((l) => l.value === list)?.about;
  return (
    <Drawer open={open} onClose={onClose} title="Look up a code" size="large" destroyOnHidden>
      <div className="bl-stack-tight">
        <div className="bl-set-scroll"><Segmented value={list} onChange={(v) => setList(String(v))} options={LISTS.map((l) => ({ value: l.value, label: l.label }))} /></div>
        <Typography.Text type="secondary">{about} Official wording, shown as the national list prints it.</Typography.Text>
        <Input.Search allowClear autoFocus placeholder="Type a code or a word" aria-label="Search codes" value={text} onChange={(e) => setText(e.target.value)} onSearch={(v) => setQ(v.trim())} />
        <Loaded query={query} rows={6}>
          {(data) => (data.codes.length ? (
            <>
              <Typography.Text type="secondary" className="bl-hint">{data.count > data.codes.length ? `Showing ${data.codes.length} of ${data.count}. Type more to narrow it down.` : `${data.codes.length} found`}</Typography.Text>
              <List size="small" dataSource={data.codes} renderItem={(item) => <List.Item><div className="bl-set-code-row"><Tag className="bl-code">{item.code}</Tag><span>{item.description}</span></div></List.Item>} />
            </>
          ) : <NothingHere text={q ? `No code matches “${q}”` : 'This list is empty'} />)}
        </Loaded>
      </div>
    </Drawer>
  );
}
