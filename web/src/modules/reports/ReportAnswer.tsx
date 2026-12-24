// The chart under an answer of the assistant, with the exact question that was put to the records. It runs again with the access of the person who reads the chat.
// Precedent: Tableau Pulse and ThoughtSpot show how each answer was searched for.
import { Button, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { emptyDefinition, useReportRun, useSavedReport, type ReportDefinition, type RunBody } from './api';
import { HowCountedBody, type HowCountedAnswer } from './HowCounted';
import { ReportVisual } from './ResultView';

export function ReportAnswer({ source }: { source: { report_id?: string; definition?: ReportDefinition; body?: RunBody } }) {
  const [how, setHow] = useState(false); const saved = useSavedReport(source.report_id); const definition = source.report_id ? saved.data?.definition : source.definition && { ...emptyDefinition(source.definition.object), ...source.definition };
  const run = useReportRun(source.report_id ? { id: source.report_id } : { definition }, { ...source.body, details: false }, { enabled: Boolean(definition) });
  const asked = useQuery({ queryKey: ['reports', 'how-counted', source.report_id ?? source.definition], queryFn: () => api<HowCountedAnswer>('/api/reports/how-counted', { json: source.report_id ? { reportId: source.report_id } : { definition } }), enabled: how && Boolean(definition), retry: false });
  if (saved.isError || run.isError) return null; // The words of the answer stand; the report is gone or closed to this person.
  return (
    <section className="as-report" aria-label={saved.data?.name ?? 'Report'}>
      {definition && run.data ? <ReportVisual result={run.data} definition={definition} height={220} /> : <Skeleton active />}
      {how && (asked.data ? <HowCountedBody how={asked.data} /> : asked.isError ? <p>Could not load the filters.</p> : <Skeleton active />)}
      <footer>
        <Button type="link" size="small" aria-expanded={how} onClick={() => setHow(!how)}>{how ? 'Hide filters and counting' : 'Filters and counting'}</Button>
        {source.report_id ? <Link to={`/reports/${source.report_id}`}>Open report</Link> : <Link to="/reports/new" state={{ definition }}>Open in report builder</Link>}
      </footer>
    </section>
  );
}
