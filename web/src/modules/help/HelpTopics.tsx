// What stands in the Help panel. It holds the whole manual, so it loads when Help is opened.
import { ArrowLeftOutlined } from '@ant-design/icons';
import { Button, Input, Typography } from 'antd';
import { Fragment, useState } from 'react';
import { articleFor, ARTICLES, searchHelp, type Article } from './articles';

const rich = (t: string) => t.split(/\*\*(.+?)\*\*/).map((x, i) => (i % 2 ? <strong key={i}>{x}</strong> : <Fragment key={i}>{x}</Fragment>));
export function HelpTopics({ pathname }: { pathname: string }) {
  const [q, setQ] = useState(''); const [article, setArticle] = useState<Article | null>(() => articleFor(pathname, new URLSearchParams(window.location.search).get('view'), new URLSearchParams(window.location.search).get('tab'), new URLSearchParams(window.location.search).get('kind'))); const found = searchHelp(q); const areas = [...new Set(ARTICLES.map((a) => a.area))];
  return (
    <>
      <Input.Search allowClear placeholder="Search help" aria-label="Search help" value={q} onChange={(e) => { setQ(e.target.value); setArticle(null); }} />
      {article ? (
        <article className="hp-article">
          <Button type="link" size="small" className="hp-all" icon={<ArrowLeftOutlined />} onClick={() => setArticle(null)}>{q ? 'Results' : 'All topics'}</Button>
          <Typography.Title level={4}>{article.title}</Typography.Title>
          {article.parts.map((p, i) => <section key={i}>{p.title && <h5>{p.title}</h5>}{p.steps && <ol>{p.steps.map((s) => <li key={s}>{rich(s)}</li>)}</ol>}{p.text?.map((s) => <p key={s}>{rich(s)}</p>)}</section>)}
        </article>
      ) : q ? (found.length ? <ul className="hp-list">{found.map((a) => <li key={a.id}><button type="button" onClick={() => setArticle(a)}>{a.title}</button></li>)}</ul> : <p className="hp-none">No help topics</p>)
        : areas.map((area) => <section key={area}><h5 className="hp-area">{area}</h5><ul className="hp-list">{ARTICLES.filter((a) => a.area === area).map((a) => <li key={a.id}><button type="button" onClick={() => setArticle(a)}>{a.title}</button></li>)}</ul></section>)}
    </>
  );
}
