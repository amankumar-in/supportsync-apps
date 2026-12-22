// A completed form laid out for paper or a PDF: the questions that were shown, the answers, scores,
// alerts, signatures, amendments and the source and licence lines.
import { Typography } from 'antd';
import { useParams } from 'react-router';
import { formatDateTime } from '../../../lib/format';
import { useClinical, type ResponsePrint } from '../api';
import { LoadError, PrintPage, SeverityTag } from '../shared';
import { DataTable } from '../../../platform/DataTable';

export function ResponsePrintPage() {
  const { id } = useParams();
  const q = useClinical<ResponsePrint>(['response-print', id], id ? `/responses/${id}/print` : null);
  if (q.isLoading) return <div className="ss-page">Loading…</div>;
  if (q.error || !q.data) return <div className="ss-page"><LoadError page error={q.error} onRetry={() => void q.refetch()} /></div>;
  const p = q.data;
  return (
    <PrintPage title={p.title} sub={p.version ? `v${p.version}` : undefined} back={`/forms/responses/${id}`} watermark={p.watermark}>
      <dl className="cl-print-header">{p.header.map((h) => <div key={h.label}><dt>{h.label}</dt><dd>{h.value}</dd></div>)}</dl>
      {p.stop && <p className="cl-print-stop"><strong>Stopped early:</strong> {p.stop}</p>}
      {p.pages.map((page, pi) => (
        <section key={pi} className="cl-print-section">
          {page.title && <Typography.Title level={4}>{page.title}</Typography.Title>}
          {page.sections.map((s, si) => (
            <div key={si}>
              {s.title && <Typography.Title level={5}>{s.title}</Typography.Title>}
              {s.description && <p className="cl-muted">{s.description}</p>}
              <table className="cl-print-table">
                <tbody>
                  {s.rows.map((row) => (row.kind === 'heading' || row.kind === 'instructions'
                    ? <tr key={row.key}><td colSpan={3} className="cl-print-subhead">{row.label}</td></tr>
                    : <tr key={row.key}><td className="cl-print-num">{row.number}</td><td className="cl-print-q">{row.label}{row.note && <div className="cl-muted">{row.note}</div>}</td><td className="cl-print-a">{row.value || '—'}</td></tr>))}
                </tbody>
              </table>
            </div>
          ))}
        </section>
      ))}
      {p.scores.length > 0 && (
        <section className="cl-print-section">
          <Typography.Title level={4}>Scores</Typography.Title>
          <DataTable opens={null} size="small" pagination={false} rowKey="key" dataSource={p.scores} columns={[{ title: 'Score', dataIndex: 'label' }, { title: 'Result', key: 'v', render: (_, s) => `${s.value ?? '—'}${s.max !== null ? ` of ${s.max}` : ''}` }, { title: 'Band', dataIndex: 'band' }, { title: 'Guidance', dataIndex: 'guidance' }]} />
        </section>
      )}
      {p.alerts.length > 0 && <section className="cl-print-section"><Typography.Title level={4}>Alerts</Typography.Title><ul>{p.alerts.map((a, i) => <li key={i}><SeverityTag severity={a.severity} /> {a.message}</li>)}</ul></section>}
      {p.resultNote && <section className="cl-print-section"><Typography.Title level={4}>Result note</Typography.Title><p className="cl-prewrap">{p.resultNote}</p></section>}
      <section className="cl-print-section">
        <Typography.Title level={4}>Signatures</Typography.Title>
        {p.signatures.length ? p.signatures.map((s, i) => <p key={i}>{s.role}: {s.name}{s.credentials ? `, ${s.credentials}` : ''}{s.signedAt ? ` · ${formatDateTime(s.signedAt)}` : ''}</p>) : <p className="cl-muted">Not signed</p>}
      </section>
      {p.amendments.length > 0 && <section className="cl-print-section"><Typography.Title level={4}>Amendments</Typography.Title>{p.amendments.map((a, i) => <div key={i} className="cl-print-amend"><strong>{formatDateTime(a.at)} · {a.by}</strong><div>Reason: {a.reason}</div><div className="cl-prewrap">{a.text}</div></div>)}</section>}
      {(p.source || p.license) && <p className="cl-muted cl-print-source">{[p.source, p.license].filter(Boolean).join(' · ')}</p>}
    </PrintPage>
  );
}
