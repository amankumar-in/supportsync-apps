import { Input, type App } from 'antd';

type ModalApi = ReturnType<typeof App.useApp>['modal'];
/** Asks which written request of the agency a change follows. Null when the person cancels. */
export function askReference(modal: ModalApi): Promise<string | null> {
  let typed = '';
  return new Promise((resolve) => {
    modal.confirm({ title: 'Written request', icon: null, okText: 'Continue', onCancel: () => resolve(null),
      content: <><p>This agency holds real records. Enter the ticket, email or order in which it asked for this change.</p><Input autoFocus maxLength={120} aria-label="Written request" onChange={(e) => { typed = e.target.value; }} /></>,
      onOk: () => { if (typed.trim().length < 2) return Promise.reject(new Error('Written request is required.')); resolve(typed.trim()); return undefined; } });
  });
}
