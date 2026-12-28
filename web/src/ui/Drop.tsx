import { Modal, Popover } from 'antd';
import { cloneElement, useState, type ReactElement, type ReactNode } from 'react';
import { useSize } from './size';

/** A panel that opens from a button: beside the button on the web, a sheet from the bottom on a phone, where a panel beside it would run off the screen. */
export function Drop({ title, content, end, open, onOpen, children }: { title: ReactNode; content: ReactNode; /** Lines up with the button's right edge. */ end?: boolean; open?: boolean; onOpen?: (open: boolean) => void; children: ReactElement<{ onClick?: () => void }> }) {
  const phone = useSize() === 'phone'; const [own, setOwn] = useState(false); const shown = open ?? own; const set = (v: boolean) => { setOwn(v); onOpen?.(v); };
  if (!phone) return <Popover trigger="click" placement={end ? 'bottomRight' : 'bottomLeft'} title={title} content={content} open={shown} onOpenChange={set}>{children}</Popover>;
  return <>{cloneElement(children, { onClick: () => set(true) })}<Modal title={title} open={shown} onCancel={() => set(false)} onOk={() => set(false)} okText="Done" cancelButtonProps={{ hidden: true }}>{content}</Modal></>;
}
