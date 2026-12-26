// Paste a referral that came as text; the AI proposes values with the words each came from, and the person keeps or removes each one.
import { App, Button, Checkbox, Input, Modal, Space } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';

interface Item { field: string; label: string; value: string; quote: string }

export function ReadText({ referralId, onUse, onClose }: { referralId: string; onUse: (values: Record<string, string>) => void; onClose: () => void }) {
  const { message } = App.useApp(); const [text, setText] = useState(''); const [items, setItems] = useState<Item[] | null>(null); const [off, setOff] = useState<string[]>([]); const [busy, setBusy] = useState(false);
  const read = async () => {
    setBusy(true);
    try { setItems((await act<{ items: Item[] }>('read_referral_text', { referral_id: referralId, text })).items); setOff([]); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'The AI could not read this.'); } finally { setBusy(false); }
  };
  const kept = (items ?? []).filter((x) => !off.includes(x.field));
  return (
    <Modal open title="Fill from referral text" onCancel={onClose} destroyOnHidden okText={items ? 'Use values' : 'Read text'} confirmLoading={busy} okButtonProps={{ disabled: items ? !kept.length : text.trim().length < 20 }}
      onOk={() => { if (!items) void read(); else { onUse(Object.fromEntries(kept.map((x) => [x.field, x.value]))); onClose(); } }}>
      {!items ? <Input.TextArea aria-label="Referral text" placeholder="Paste the email, fax or letter" value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 8, maxRows: 16 }} maxLength={8000} />
        : <Space orientation="vertical" className="ss-full">
          {items.length === 0 && <p>The text states none of the empty fields.</p>}
          {items.map((x) => (
            <Checkbox key={x.field} checked={!off.includes(x.field)} onChange={(e) => setOff(e.target.checked ? off.filter((k) => k !== x.field) : [...off, x.field])}>
              <strong>{x.label}:</strong> {x.value}<span className="l-quiet l-block l-any">“{x.quote}”</span>
            </Checkbox>
          ))}
          <Button type="link" className="l-p0" onClick={() => setItems(null)}>Change the text</Button>
          <p className="ri-small l-quiet">Nothing is saved until you press Save on the referral.</p>
        </Space>}
    </Modal>
  );
}
