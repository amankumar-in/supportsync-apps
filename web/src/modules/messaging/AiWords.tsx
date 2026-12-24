// What AI made of a conversation, shown to read and check before anything is done with it
// (Front: AI summaries and translation). Nothing is saved or sent from here.
import { useQuery } from '@tanstack/react-query';
import { Button, Modal, Spin } from 'antd';
import { act } from '../cards/data';

export interface Ask { title: string; name: 'summarize_conversation' | 'translate_in_conversation'; input: Record<string, unknown> }

export function AiWords({ ask, onClose, onUse }: { ask: Ask | null; onClose: () => void; onUse?: (text: string) => void }) {
  const q = useQuery({ queryKey: ['messaging', 'ai-words', ask?.name, ask?.input], enabled: Boolean(ask), retry: false, staleTime: 0, gcTime: 0, queryFn: () => act<{ text?: string; summary?: string; open?: string[] }>(ask!.name, ask!.input) });
  const text = q.data?.text ?? q.data?.summary;
  return (
    <Modal title={ask?.title} open={Boolean(ask)} onCancel={onClose} destroyOnHidden
      footer={<><Button onClick={onClose}>Close</Button>{onUse && text && <Button type="primary" onClick={() => { onUse(text); onClose(); }}>Use this</Button>}</>}>
      {q.isFetching ? <Spin /> : q.error ? <p>{q.error instanceof Error ? q.error.message : 'AI could not do this now.'}</p> : (
        <>
          <p className="ss-longtext">{text}</p>
          {(q.data?.open?.length ?? 0) > 0 && <><h4>Still open</h4><ul>{q.data!.open!.map((x) => <li key={x}>{x}</li>)}</ul></>}
          {text && <p className="msg-quiet">Written by AI. Check it before you rely on it.</p>}
        </>
      )}
    </Modal>
  );
}
