// The way back to the setup steps from a page that one of them opened. Precedent: Shopify's setup guide keeps the way back.
import { Alert } from 'antd';
import { Link, useLocation } from 'react-router';

const KEY = 'ss-setup-step';
export const openedFromSetup = (to: string) => sessionStorage.setItem(KEY, to.split('?')[0]!);

export function SetupBack() {
  const { pathname } = useLocation();
  const from = sessionStorage.getItem(KEY);
  // Admin home is the way back itself: there the step is over.
  if (pathname === '/admin') { sessionStorage.removeItem(KEY); return null; }
  if (!from || !(pathname === from || pathname.startsWith(`${from}/`))) return null;
  return <Alert type="info" banner showIcon={false} title="Setup step" action={<Link to="/admin?tab=steps">Back to setup steps</Link>} />;
}
