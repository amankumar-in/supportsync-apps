// Puts a booking page on another website: in the page, behind a button, or as a link. Precedent: Calendly's embed options.
import { CopyOutlined } from '@ant-design/icons';
import { App, Button, Input, Modal, Segmented, Typography } from 'antd';
import { useState } from 'react';

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function EmbedDialog({ page, onClose }: { page: { name: string; url: string }; onClose: () => void }) {
  const { message } = App.useApp();
  const [kind, setKind] = useState<'inline' | 'popup' | 'link'>('inline');
  const [text, setText] = useState('Book an appointment');
  const src = `${page.url}?embed=1`;
  const code = kind === 'link' ? page.url
    : kind === 'inline' ? `<iframe src="${attr(src)}" title="${attr(page.name)}" style="width:100%;min-height:760px;border:0" loading="lazy"></iframe>`
    : `<button type="button" onclick="document.getElementById('supportsync-booking').showModal()">${attr(text)}</button>\n<dialog id="supportsync-booking" style="width:min(960px,96vw);height:min(820px,94vh);padding:0;border:0;border-radius:8px">\n  <form method="dialog" style="text-align:right;padding:8px"><button aria-label="Close">✕</button></form>\n  <iframe src="${attr(src)}" title="${attr(page.name)}" style="width:100%;height:calc(100% - 48px);border:0" loading="lazy"></iframe>\n</dialog>`;
  return (
    <Modal open title="Share or embed" footer={<Button type="primary" icon={<CopyOutlined />} onClick={() => { void navigator.clipboard.writeText(code); void message.success('Copied'); }}>Copy</Button>} onCancel={onClose} width={620} destroyOnHidden>
      <Segmented className="ss-gap-bottom" value={kind} onChange={(k) => setKind(k as typeof kind)} options={[{ value: 'inline', label: 'In a web page' }, { value: 'popup', label: 'Button and window' }, { value: 'link', label: 'Link' }]} />
      {kind === 'popup' && <Input className="ss-gap-bottom" addonBefore="Button text" value={text} maxLength={60} onChange={(e) => setText(e.target.value)} aria-label="Button text" />}
      <Input.TextArea key={kind} readOnly value={code} autoSize={{ minRows: 2, maxRows: 12 }} aria-label="Code" className="cal-code" onFocus={(e) => e.target.select()} />
      {kind !== 'link' && <Typography.Paragraph type="secondary" className="ss-gap-top">Paste this where the booking page should appear on your website.</Typography.Paragraph>}
    </Modal>
  );
}
