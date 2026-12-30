// A completed form laid out for paper or a PDF: the questions that were shown, the answers, scores,
// alerts, signatures, amendments and the source and licence lines.
import { useParams } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useClinical, type ResponsePrint } from '../api';
import { LoadError, PrintPage, SeverityTag } from '../shared';
import { Skeleton } from 'antd';
import { Page } from '../../../ui/Page';
import { DataTable } from '../../../platform/DataTable';

/** The server sends a date as it is stored; on paper it reads as every other date does. */
const words = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDate(value) : value);

export function ResponsePrintPage() {
  const { id } = useParams();
  const q = useClinical<ResponsePrint>(['response-print', id], id ? `/responses/${id}/print` : null);
  if (q.isLoading) return <Page><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (q.error || !q.data) return <Page><LoadError page error={q.error} onRetry={() => void q.refetch()} /></Page>;
  const p = q.data;
  // What the head of the paper says already is not said again as an answer.
  const inHead = (row: { label: string; value?: string | null }) => p.header.some((h) => h.value && row.value === h.value && (h.label === row.label || /date/i.test(row.label)));
  const numbered = p.pages.some((page) => page.sections.some((s) => s.rows.some((row) => row.number)));
  return (
    <PrintPage title={p.title} sub={p.version ? `Version ${p.version}` : undefined} back={`/forms/responses/${id}`} watermark={p.watermark}>
      <dl className="cl-print-header">{p.header.map((h) => <div key={h.label}><dt>{h.label}</dt><dd>{h.value ? words(h.value) : 'Not recorded'}</dd></div>)}</dl>
      {p.stop && <p className="cl-print-stop"><strong>Stopped early:</strong> {p.stop}</p>}
      {p.instructions && <p>{p.instructions}</p>}
      {p.pages.map((page, pi) => (
        <section key={pi} className="cl-print-section">
          {page.title && <h2 className="cl-print-h">{page.title}</h2>}
          {page.sections.map((s, si) => (
            <div key={si}>
              {s.title && <h3 className="cl-print-h">{s.title}</h3>}
              {s.description && <p className="l-faint">{s.description}</p>}
              <table className="cl-print-table">
                <tbody>
                  {s.rows.filter((row) => !inHead(row)).map((row) => (row.kind === 'heading' || row.kind === 'instructions'
                    ? <tr key={row.key}><td colSpan={numbered ? 3 : 2} className="cl-print-subhead">{row.label}</td></tr>
                    : <tr key={row.key}>{numbered && <td className="cl-print-num">{row.number}</td>}<td className="cl-print-q">{row.label}{row.note && <div className="l-faint">{row.note}</div>}</td><td className={!row.value || row.value.startsWith('Not asked') ? 'cl-print-a is-none' : 'cl-print-a'}>{row.value ? words(row.value) : 'Not answered'}</td></tr>))}
                </tbody>
              </table>
            </div>
          ))}
        </section>
      ))}
      {p.scores.length > 0 && (
        <section className="cl-print-section">
          <h2 className="cl-print-h">Scores</h2>
          <DataTable opens={null} pagination={false} rowKey="key" dataSource={p.scores} columns={[{ title: 'Score', dataIndex: 'label' }, { title: 'Result', key: 'v', render: (_, s) => `${s.value ?? '—'}${s.max !== null ? ` of ${s.max}` : ''}` }, { title: 'Band', dataIndex: 'band' }, { title: 'Guidance', dataIndex: 'guidance' }]} />
        </section>
      )}
      {p.alerts.length > 0 && <section className="cl-print-section"><h2 className="cl-print-h">Alerts</h2><ul>{p.alerts.map((a, i) => <li key={i}><SeverityTag severity={a.severity} /> {a.message}</li>)}</ul></section>}
      {p.resultNote && <section className="cl-print-section"><h2 className="cl-print-h">Result note</h2><p className="cl-prewrap">{p.resultNote}</p></section>}
      <section className="cl-print-section">
        <h2 className="cl-print-h">Signatures</h2>
        {p.signatures.length ? p.signatures.map((s, i) => <p key={i}>{s.role}: {s.name}{s.credentials ? `, ${s.credentials}` : ''}{s.signedAt ? ` · ${formatDateTime(s.signedAt)}` : ''}</p>) : <p className="l-faint">Not signed</p>}
      </section>
      {p.amendments.length > 0 && <section className="cl-print-section"><h2 className="cl-print-h">Amendments</h2>{p.amendments.map((a, i) => <div key={i} className="cl-print-amend"><strong>{formatDateTime(a.at)} · {a.by}</strong><div>Reason: {a.reason}</div><div className="cl-prewrap">{a.text}</div></div>)}</section>}
      {(p.source || p.license) && <p className="l-faint cl-print-source">{[p.source, p.license].filter(Boolean).join(' · ')}</p>}
    </PrintPage>
  );
}
