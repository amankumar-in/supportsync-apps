// The browser's own question about leaving cannot say what is not saved. When a page has asked it and the person stays, this names the work (CLIN-007).
// Editors only call `preventDefault` on `beforeunload`; nothing else is needed from them.
import { App } from 'antd';
import { useEffect } from 'react';
import { APP_NAME } from './title';

/** The page's own heading, as it stands on the screen: "Progress note", "PHQ-9". */
const openWork = () => document.querySelector('.ss-page-title')?.firstChild?.textContent?.trim() || document.title.split(' · ').find((t) => t !== APP_NAME) || 'This page';

export function useUnsavedNotice(): void {
  const { notification } = App.useApp();
  useEffect(() => {
    // The timer runs only after the person answered the browser's question by staying.
    const ask = (e: BeforeUnloadEvent) => { window.setTimeout(() => { if (e.defaultPrevented) notification.warning({ key: 'unsaved', title: `Not saved yet: ${openWork()}`, description: 'Wait until it says Saved, or save it, before you close this tab.', duration: 8 }); }, 0); };
    window.addEventListener('beforeunload', ask); return () => window.removeEventListener('beforeunload', ask);
  }, [notification]);
}
