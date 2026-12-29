// A refusal because something is missing on another page leads there: the server names the page (api `needs`), and this offers the
// button beside the screen's own sentence, without repeating it.
// Follows the "Go to …" action on a blocking notice, as in Stripe's dashboard and Jira.
import { App, Button } from 'antd';
import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { FIX_EVENT, type Fix } from '../lib/api';
import { useMeta } from '../lib/meta';
import { address } from '../lib/sales-home';
import { refuseInDialog } from '../ui/refused';

export function FixFirst() {
  const { notification } = App.useApp(); const navigate = useNavigate(); const { can } = useMeta();
  useEffect(() => {
    const offer = (e: Event) => {
      const { fix } = (e as CustomEvent<{ fix: Fix }>).detail;
      if (fix.may && !can(fix.may)) return;
      const button = <Button type="primary" onClick={() => {
        notification.destroy('fix-first');
        // Over a form that is being filled in, the other page opens beside it, so that nothing typed is lost.
        if (document.querySelector('.ant-drawer-open, .ant-modal-wrap:not([style*="display: none"])')) window.open(address(fix.to), '_blank'); else navigate(fix.to);
      }}>{fix.label}</Button>;
      const line = () => notification.info({ key: 'fix-first', className: 'ss-fix', duration: 15, title: button });
      // Behind a dialog the button could not be seen or pressed: it stands in the dialog, with the reason.
      if (!refuseInDialog('fix-first', button, line)) line();
    };
    window.addEventListener(FIX_EVENT, offer);
    return () => window.removeEventListener(FIX_EVENT, offer);
  }, [notification, navigate, can]);
  return null;
}
