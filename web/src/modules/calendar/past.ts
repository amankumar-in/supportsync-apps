import type { App } from 'antd';

/** Resolves true when the person confirms saving an appointment at a time that has passed. */
export function confirmPast(modal: ReturnType<typeof App.useApp>['modal'], when: string): Promise<boolean> {
  return new Promise((resolve) => {
    modal.confirm({ title: 'This appointment is in the past', content: `${when} has already passed. Save it as a past appointment (late entry)?`, okText: 'Save as past appointment', cancelText: 'Change the time', onOk: () => resolve(true), onCancel: () => resolve(false) });
  });
}

export const whenLabel = (at: Date, tz: string, format: '12h' | '24h') => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: format !== '24h' }).format(at);

