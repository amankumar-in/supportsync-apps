import { Form, Input, type App } from 'antd';

type ModalApi = ReturnType<typeof App.useApp>['modal'];

/** Asks which written request of the agency a change follows. Null when the person cancels. */
export function askReference(modal: ModalApi): Promise<string | null> {
  let typed = '';
  return new Promise((resolve) => {
    const content = (missing: boolean) => (
      <>
        <p>This agency holds real records. Enter the ticket, email or order in which it asked for this change.</p>
        <Form layout="vertical" component="div">
          <Form.Item validateStatus={missing ? 'error' : undefined} help={missing ? 'Written request is required.' : undefined}>
            <Input autoFocus maxLength={120} aria-label="Written request" onChange={(e) => { typed = e.target.value; }} />
          </Form.Item>
        </Form>
      </>
    );
    const dialog = modal.confirm({ title: 'Written request', icon: null, okText: 'Continue', onCancel: () => resolve(null), content: content(false),
      // Taking `close` keeps the dialog open until it is called.
      onOk: (close: () => void) => { if (typed.trim().length < 2) { dialog.update({ content: content(true) }); return; } close(); resolve(typed.trim()); } });
  });
}
