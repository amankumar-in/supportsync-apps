// Help: opens at the topic for the screen, searches the whole manual. Precedent: the help panels of Salesforce and Epic.
import { ArrowLeftOutlined } from '@ant-design/icons';
import { Button, Drawer, Input, Tooltip, Typography } from 'antd';
import { Fragment, useState } from 'react';
import { useLocation } from 'react-router';
import '../../styles/help.css';
import { Icon } from '../../ui/Icon';
import { articleFor, ARTICLES, searchHelp, type Article } from './articles';

const rich = (t: string) => t.split(/\*\*(.+?)\*\*/).map((x, i) => (i % 2 ? <strong key={i}>{x}</strong> : <Fragment key={i}>{x}</Fragment>));
/** `named` is the button with its word, for the phone's More menu. */
export function HelpButton({ named = false }: { named?: boolean }) {
  const { pathname } = useLocation(); const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [article, setArticle] = useState<Article | null>(null);
  const show = () => { setArticle(articleFor(pathname)); setQ(''); setOpen(true); }; const found = searchHelp(q); const areas = [...new Set(ARTICLES.map((a) => a.area))];
  return (
    <>
      {named ? <Button icon={<Icon name="help" />} onClick={show}>Help</Button> : <Tooltip title="Help"><Button type="text" icon={<Icon name="help" size={20} />} aria-label="Help" onClick={show} /></Tooltip>}
      <Drawer open={open} onClose={() => setOpen(false)} title="Help" size={420} mask={false} rootClassName="hp-drawer">
        <Input.Search allowClear placeholder="Search help" aria-label="Search help" value={q} onChange={(e) => { setQ(e.target.value); setArticle(null); }} />
        {article ? (
          <article className="hp-article">
            <Button type="link" size="small" className="hp-all" icon={<ArrowLeftOutlined />} onClick={() => setArticle(null)}>{q ? 'Results' : 'All topics'}</Button>
            <Typography.Title level={4}>{article.title}</Typography.Title>
            {article.parts.map((p, i) => <section key={i}>{p.title && <h5>{p.title}</h5>}{p.steps && <ol>{p.steps.map((s) => <li key={s}>{rich(s)}</li>)}</ol>}{p.text?.map((s) => <p key={s}>{rich(s)}</p>)}</section>)}
          </article>
        ) : q ? (found.length ? <ul className="hp-list">{found.map((a) => <li key={a.id}><button type="button" onClick={() => setArticle(a)}>{a.title}</button></li>)}</ul> : <p className="hp-none">No help topics</p>)
          : areas.map((area) => <section key={area}><h5 className="hp-area">{area}</h5><ul className="hp-list">{ARTICLES.filter((a) => a.area === area).map((a) => <li key={a.id}><button type="button" onClick={() => setArticle(a)}>{a.title}</button></li>)}</ul></section>)}
      </Drawer>
    </>
  );
}
