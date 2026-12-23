import { Alert, Input, type App } from 'antd';
import { capi, errorText } from './api';

type ModalApi = ReturnType<typeof App.useApp>['modal'];
/** Asks the Operator for the password. Stays open while it is wrong. False when the person cancels. */
export function askPassword(modal: ModalApi): Promise<boolean> {
  let password = '';
  return new Promise((resolve) => {
    const body = (problem?: string) => <>{problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}<Input.Password autoFocus autoComplete="current-password" aria-label="Your password" onChange={(e) => { password = e.target.value; }} onPressEnter={() => void check()} /></>;
    const check = async () => { try { await capi('/api/console/confirm', { json: { password } }); resolve(true); dialog.destroy(); } catch (e) { dialog.update({ content: body(errorText(e)) }); throw e; } };
    const dialog = modal.confirm({ title: 'Enter your password', icon: null, okText: 'Continue', content: body(), onOk: check, onCancel: () => resolve(false) });
  });
}
