// A record on paper or as a PDF: the filled fields this person may see. Each print is kept in the audit log.
import { useAskAdmin } from './denied';
import { useQuery } from '@tanstack/react-query';
import { Result } from 'antd';
import { useEffect } from 'react';
import { useParams } from 'react-router';
import { act } from '../lib/act';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import type { RecordRow } from '../lib/types';
import { LoadError, PrintPage } from '../modules/clinical/shared';
import { Facts } from '../ui/Page';
import { FieldValue } from './FieldValue';
import { isFilled, sectionsOf } from './RecordDetails';

export function RecordPrintPage() {
  const askAdmin = useAskAdmin();
  const { object = '', id = '' } = useParams(); const { object: defOf, can } = useMeta(); const def = defOf(object); const may = can(`${object}.print`);
  const { data, error, refetch } = useQuery({ queryKey: ['record', object, id, 'print'], enabled: may, queryFn: () => api<RecordRow>(`/api/o/${object}/${id}`) });
  useEffect(() => {
    if (!may) return undefined;
    const record = () => void act('record_print', { object, id }).catch(() => undefined);
    window.addEventListener('beforeprint', record); return () => window.removeEventListener('beforeprint', record);
  }, [object, id, may]);
  if (!may || !def) return <Result status="403" title="You do not have access to print records" subTitle={askAdmin} />;
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />;
  if (!data) return <div className="ss-page" aria-busy="true" />;
  const sections = sectionsOf(def, data, can).map((s) => ({ ...s, fields: s.fields.filter((f) => isFilled(data, f)) })).filter((s) => s.fields.length); const number = data.number ? String(data.number) : '';
  return (
    <PrintPage noHealth={!def.phi && !def.fields.some((f) => f.ref === 'member')} title={data._name || def.label} back={`/o/${object}/${id}`} sub={<><span>{def.label}</span>{number && number !== data._name && <span>{number}</span>}</>}>
      {sections.map((s) => <section key={s.key} className="rp-section"><h4>{s.label}</h4><Facts items={s.fields.map((f) => [f.label, <FieldValue key={f.key} field={f} record={data} />])} /></section>)}
    </PrintPage>
  );
}
