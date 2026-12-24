// Small parts of the API pages: a block of code that can be copied, and the dialog that shows a secret once.
import { App, Button, Modal } from 'antd';
import { useState } from 'react';
import { Notice } from '../../ui/Page';

export function useCopy() { const { message } = App.useApp(); return async (text: string, done: string) => { try { await navigator.clipboard.writeText(text); void message.success(done); } catch { void message.error('Your browser did not allow copying. Select the text and copy it.'); } }; }
export function Code({ children, label, what = 'Copied' }: { children: string; label: string; what?: string }) {
  const copy = useCopy(); return <div className="dv-code"><div className="dv-code-head"><span>{label}</span><Button size="small" type="text" onClick={() => void copy(children, what)}>Copy</Button></div><pre tabIndex={0} aria-label={label}>{children}</pre></div>;
}
export interface Shown { title: string; secret: string; /** What happens next, in one sentence. */ next?: string }
/** A secret is shown once. The dialog closes only by its button, after the person had the chance to copy it. */
export function SecretOnce({ of, onClose }: { of: Shown | null; onClose: () => void }) {
  const copy = useCopy(); const [copied, setCopied] = useState(false); const { modal } = App.useApp(); const leave = () => { setCopied(false); onClose(); };
  return (
    <Modal open={Boolean(of)} title={of?.title} closable={false} keyboard={false} mask={{ closable: false }} width={640} destroyOnHidden footer={<Button type="primary" onClick={() => (copied ? leave() : modal.confirm({ title: 'Close without copying the secret?', content: 'It is not shown again.', okText: 'Close', cancelText: 'Go back', onOk: leave }))}>Done</Button>}>
      <Notice of={[{ tone: 'warn', title: 'Copy the secret now', why: `It is not shown again. Keep it in the secret store of the other system, not in an email or a chat.${of?.next ? ` ${of.next}` : ''}` }]} />
      <div className="dv-secret"><code>{of?.secret}</code><Button onClick={() => { void copy(of!.secret, 'Secret copied'); setCopied(true); }}>Copy</Button></div>
    </Modal>
  );
}
