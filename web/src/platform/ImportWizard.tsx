import { InboxOutlined } from '@ant-design/icons';
import { Alert, App, Button, Modal, Select, Steps, Table, Tag, Typography, Upload } from 'antd';
import { useMemo, useState } from 'react';
import { api, download } from '../lib/api';
import { useMeta } from '../lib/meta';
import type { FieldDef } from '../lib/types';

/** Reads a CSV file: quoted cells, commas and line breaks inside quotes, and a leading byte-order mark. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quoted) {
      if (ch === '"') { if (input[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

interface ImportResult { row: number; status: 'created' | 'updated' | 'error' | 'ok'; message?: string }

export function ImportWizard({ object, open, onClose }: { object: string; open: boolean; onClose: () => void }) {
  const { object: getObject } = useMeta();
  const { message } = App.useApp();
  const def = getObject(object)!;
  const fields = useMemo(() => def.fields.filter((f) => !f.readOnly && !['autonumber', 'json', 'lookup', 'user'].includes(f.type)), [def]);
  const [step, setStep] = useState(0);
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Array<string | null>>([]);
  const [matchField, setMatchField] = useState<string | undefined>();
  const [results, setResults] = useState<ImportResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const header = rows[0] ?? [];
  const body = rows.slice(1);

  const reset = () => { setStep(0); setRows([]); setMapping([]); setResults(null); setMatchField(undefined); };
  const close = () => { reset(); onClose(); };

  const load = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) { message.error('The file is larger than 5 MB. Split it into smaller files.'); return; }
    const parsed = parseCsv(await file.text());
    if (parsed.length < 2) { message.error('The file needs a header row and at least one row of data.'); return; }
    if (parsed.length > 2001) { message.error('A file can hold up to 2,000 rows. Split it into smaller files.'); return; }
    setRows(parsed);
    setMapping(parsed[0]!.map((h) => fields.find((f) => norm(f.label) === norm(h) || norm(f.key) === norm(h))?.key ?? null));
    setStep(1);
  };

  const payload = () => body.map((r) => {
    const out: Record<string, unknown> = {};
    mapping.forEach((key, i) => { if (key && r[i] !== undefined && r[i]!.trim() !== '') out[key] = r[i]!.trim(); });
    return out;
  });

  const missingRequired = fields.filter((f) => f.required && f.default === undefined && !mapping.includes(f.key));

  const run = async () => {
    setBusy(true);
    try {
      const response = await api<{ results: ImportResult[] }>(`/api/o/${object}/import`, { json: { rows: payload(), matchField } });
      setResults(response.results);
      setStep(2);
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'The import failed.');
    } finally {
      setBusy(false);
    }
  };

  const template = () => {
    const blob = new Blob([`\uFEFF${fields.map((f) => `"${f.label.replace(/"/g, '""')}"`).join(',')}\n`], { type: 'text/csv' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${object}-import-template.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const errors = results?.filter((r) => r.status === 'error') ?? [];
  const optionsFor = (current: string | null) => fields.filter((f: FieldDef) => f.key === current || !mapping.includes(f.key)).map((f) => ({ value: f.key, label: f.required ? `${f.label} (required)` : f.label }));

  return (
    <Modal title={`Import ${def.plural.toLowerCase()}`} open={open} onCancel={close} width={860} footer={null} destroyOnHidden>
      <Steps size="small" current={step} className="ss-gap-bottom" items={[{ title: 'Choose a file' }, { title: 'Match columns' }, { title: 'Results' }]} />
      {step === 0 && (
        <>
          <Upload.Dragger accept=".csv,text/csv" multiple={false} showUploadList={false} beforeUpload={(file) => { void load(file); return false; }}>
            <p className="ant-upload-drag-icon"><InboxOutlined /></p>
            <p className="ant-upload-text">Drop a CSV file here, or click to choose one</p>
            <p className="ant-upload-hint">The first row must hold the column names. Up to 2,000 rows. Save spreadsheets as CSV first.</p>
          </Upload.Dragger>
          <Button type="link" onClick={template}>Download a blank template with the right column names</Button>
        </>
      )}
      {step === 1 && (
        <>
          <Typography.Paragraph>{body.length.toLocaleString('en-US')} rows found. Choose which field each column goes into. Columns set to “Do not import” are skipped.</Typography.Paragraph>
          {missingRequired.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`Required fields not matched yet: ${missingRequired.map((f) => f.label).join(', ')}`} />}
          <Table
            size="small" pagination={false} rowKey="index" scroll={{ y: 320 }}
            dataSource={header.map((name, index) => ({ index, name, sample: body.slice(0, 3).map((r) => r[index]).filter(Boolean).join(' · ') }))}
            columns={[
              { title: 'Column in your file', dataIndex: 'name' },
              { title: 'Examples', dataIndex: 'sample', ellipsis: true },
              { title: 'Goes into', width: 280, render: (_, row) => <Select className="ss-full" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Do not import" value={mapping[row.index] ?? undefined} onChange={(v) => setMapping(mapping.map((m, i) => (i === row.index ? v ?? null : m)))} options={optionsFor(mapping[row.index] ?? null)} /> },
            ]}
          />
          <div className="ss-import-match">
            <Typography.Text>If a record already exists with the same</Typography.Text>
            <Select allowClear className="ss-import-match-field" placeholder="(always add as new)" value={matchField} onChange={setMatchField} options={fields.filter((f) => mapping.includes(f.key)).map((f) => ({ value: f.key, label: f.label }))} />
            <Typography.Text>update it instead of adding a new one.</Typography.Text>
          </div>
          <div className="ss-modal-actions">
            <Button onClick={reset}>Back</Button>
            <Button type="primary" loading={busy} disabled={missingRequired.length > 0 || !mapping.some(Boolean)} onClick={() => void run()}>Import {body.length.toLocaleString('en-US')} rows</Button>
          </div>
        </>
      )}
      {step === 2 && results && (
        <>
          <Alert
            type={errors.length ? 'warning' : 'success'} showIcon className="ss-gap-bottom"
            title={`${results.filter((r) => r.status === 'created').length} added, ${results.filter((r) => r.status === 'updated').length} updated, ${errors.length} not imported`}
            description={errors.length ? 'Fix the rows below in your file and import just those rows again.' : undefined}
          />
          {errors.length > 0 && (
            <Table size="small" rowKey="row" pagination={{ pageSize: 8, hideOnSinglePage: true }} dataSource={errors}
              columns={[{ title: 'Row in file', dataIndex: 'row', width: 110, render: (row: number) => row + 1 }, { title: 'Problem', dataIndex: 'message' }, { title: '', width: 90, render: () => <Tag color="red">Skipped</Tag> }]} />
          )}
          <div className="ss-modal-actions"><Button onClick={reset}>Import another file</Button><Button type="primary" onClick={close}>Done</Button></div>
        </>
      )}
    </Modal>
  );
}
void download;
