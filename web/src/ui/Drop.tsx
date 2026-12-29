import { Modal, Popover } from 'antd';
import { cloneElement, useState, type ReactElement, type ReactNode } from 'react';
import { useSize } from './size';

/** A panel that opens from a button: beside the button on the web, a sheet from the bottom on a phone, where a panel beside it would run off the screen. The sheet is as high as what it holds, so the list stays in view over it (Linktree's filters, looked at on Mobbin). */
export function Drop({ title, content, end, done = 'Done', open, onOpen, children }: { title: ReactNode; content: ReactNode; /** The button that closes the sheet on a phone: what comes out of it (“Show 12 members”). `null` where there is nothing to be done with: the X alone closes it. */ done?: string | null; /** Lines up with the button's right edge. */ end?: boolean; open?: boolean; onOpen?: (open: boolean) => void; children: ReactElement<{ onClick?: () => void }> }) {
  const phone = useSize() === 'phone'; const [own, setOwn] = useState(false); const shown = open ?? own; const set = (v: boolean) => { setOwn(v); onOpen?.(v); };
  if (!phone) return <Popover trigger="click" placement={end ? 'bottomRight' : 'bottomLeft'} title={title} content={content} open={shown} onOpenChange={set}>{children}</Popover>;
  return <>{cloneElement(children, { onClick: () => set(true) })}<Modal className="ss-drop" title={title} open={shown} onCancel={() => set(false)} onOk={() => set(false)} okText={done} cancelButtonProps={{ hidden: true }} {...(done === null ? { footer: null } : {})}>{content}</Modal></>;
}
