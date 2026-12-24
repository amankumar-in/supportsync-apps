// "Text" beside "Call" on a phone, for a partner or a professional contact. A member or a prospective member is texted
// through Messages, which keeps the consent and quiet-hour rules; their records have no such button.
import { Button } from 'antd';
import { Icon } from '../ui/Icon';

export function TextFromPhone({ number }: { number: unknown }) {
  if (!number) return null;
  return <Button className="ss-only-narrow" href={`sms:${String(number)}`} icon={<Icon name="chat" />}>Text</Button>;
}
