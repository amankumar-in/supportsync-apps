// What happened to each signer's link: sent, to be handed over (shown once), or not sent with the reasons why.
import { App, Button } from 'antd';
import type { LinkResult } from './types';

export function LinkList({ links }: { links: LinkResult[] }) {
  const { message } = App.useApp();
  const copy = async (url: string) => { await navigator.clipboard.writeText(url); message.success('Link copied'); };
  return (
    <ul className="sg-results">
      {links.map((link) => (
        <li key={link.signer_id}>
          <span><b>{link.name ?? 'Signer'}</b>
            <small>{link.refused ?? (link.off ? 'Not sent, email is off. Give them this link. It is shown once and is for them alone.' : link.url ? 'Give them this link. It is shown once and is for them alone.' : link.delivered ? 'Link sent' : 'Not sent yet')}</small>
            {link.url && <code className="sg-code">{link.url}</code>}
          </span>
          {link.url && <Button size="small" onClick={() => void copy(link.url!)}>Copy link</Button>}
        </li>
      ))}
    </ul>
  );
}
