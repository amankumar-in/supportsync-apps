// Prints a chart: which parts, from when to when, as one PDF with who printed it on every page. Precedent: Epic's “Print chart”.
import { Checkbox, Form } from 'antd';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { fetchBytes, saveBytes } from '../documents/api';
import { Ask } from '../programs/Ask';
import '../../styles/notes.css';

const PARTS: Array<[string, string, string]> = [['summary', 'Chart summary', 'diagnosis.view'], ['care_plans', 'Care plans', 'care_plan.view'], ['notes', 'Notes', 'note.view'], ['assessments', 'Assessments', 'form_response.view']];

export function ChartPaper({ memberId, parts, onClose }: { memberId: string; parts?: string[]; onClose: () => void }) {
  const { can } = useMeta(); const open = PARTS.filter(([, , need]) => can(need));
  const run = async (v: Record<string, unknown>) => { const f = await fetchBytes(`/api/clinical/members/${memberId}/chart-paper`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ parts: v.parts, from: v.from ?? null, to: v.to ?? null }) }); saveBytes(f.data, f.type, f.name); };
  return (
    <Ask title="Print chart" ok="Download PDF" done="PDF downloaded" onClose={onClose} run={run} initial={{ parts: parts ?? open.map(([k]) => k) }}>
      <Form.Item name="parts" label="Include" rules={[{ required: true, type: 'array', min: 1, message: 'Choose at least one part of the chart.' }]}><Checkbox.Group className="cp-parts" options={open.map(([value, label]) => ({ value, label }))} /></Form.Item>
      <div className="nt-pair"><Form.Item name="from" label="From"><DateInput /></Form.Item><Form.Item name="to" label="To"><DateInput /></Form.Item></div>
      <p className="ss-quiet">Drafts and restricted records are left out. To send records to somebody, use a records request.</p>
    </Ask>
  );
}
