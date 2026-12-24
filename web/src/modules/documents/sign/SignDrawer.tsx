// A document that waits for the signed-in person, signed where they are: beside the list or the request it stands in (FORM-231).
import { Drawer } from 'antd';
import { SignInside } from './PublicSignPage';

/** `url` is the private address the server just made for this one signature. */
export function SignDrawer({ url, title, onClose }: { url: string | null; title: string; onClose: () => void }) {
  return <Drawer open={Boolean(url)} title={title} size={960} onClose={onClose} destroyOnHidden className="ss-form-drawer">{url && <SignInside token={decodeURIComponent(url.split('/').at(-1)!)} onEnd={onClose} />}</Drawer>;
}
