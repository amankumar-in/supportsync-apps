// Paste a raw answer from a payer's portal (271, 999 or TA1) and read it in plain words. Nothing is saved.
import { ClearOutlined, FileSearchOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Col, Descriptions, Empty, Input, Result, Row, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { ResultCard } from './ResultCard';
import { errorText } from './shared';
import type { ParseResult } from './types';

const KIND_WORDS: Record<ParseResult['kind'], string> = {
  '271': 'Eligibility response (271)',
  '999': 'Acknowledgment (999): no coverage information',
  TA1: 'Interchange acknowledgment (TA1): no coverage information',
};

export function ParseTool() {
  const { can } = useMeta();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<ParseResult | null>(null);

  const read = async () => {
    setProblem(null);
    if (text.trim().length < 20) { setProblem('Message is required. It starts with ISA.'); return; }
    setBusy(true);
    try { setResult(await api<ParseResult>('/api/eligibility/parse', { json: { x12: text.trim() } })); }
    catch (error) { setResult(null); setProblem(errorText(error, 'Could not read message.')); }
    finally { setBusy(false); }
  };

  if (!can('eligibility.run')) return <Alert type="info" showIcon title="Your role can’t parse messages" description="Parsing messages needs permission to run eligibility checks." />;
  const parsed = result?.parsed;
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={9}>
        <Card title="Parse message" className="elig-card">
          <label htmlFor="elig-paste" className="ss-sr-only">Message text</label>
          <Input.TextArea
            id="elig-paste" className="elig-paste" autoSize={{ minRows: 8, maxRows: 18 }} maxLength={500000} spellCheck={false} placeholder="ISA*00*          *00*          *ZZ*…" value={text}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void read(); }}
          />
          {problem && <Alert type="error" showIcon className="ss-gap-top" title={problem} role="alert" />}
          <div className="elig-paste-actions">
            <Button type="primary" icon={<FileSearchOutlined />} loading={busy} onClick={() => void read()}>Parse message</Button>
            <Button icon={<ClearOutlined />} disabled={!text && !result} onClick={() => { setText(''); setResult(null); setProblem(null); }}>Clear</Button>
          </div>
        </Card>
      </Col>
      <Col xs={24} xl={15}>
        <Card className="elig-card">
          {!result || !parsed ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No message parsed" /> : (
            <div className="elig-stack">
              <Alert type="info" showIcon title={KIND_WORDS[result.kind]} description="Not saved. Doesn’t update member coverage." />
              {result.kind === '271' && result.summary && <ResultCard data={{ check: null, summary: result.summary }} />}
              {result.kind === '271' && (parsed.structureIssues?.length ?? 0) > 0 && (
                <Alert type="warning" showIcon title="Structure warnings" description={<ul className="elig-list">{parsed.structureIssues!.map((issue, i) => <li key={i}>{issue}</li>)}</ul>} />
              )}
              {result.kind === '999' && (
                <>
                  <Result
                    className="elig-ack" status={parsed.accepted ? 'success' : 'error'}
                    title={parsed.accepted ? 'Accepted' : 'Rejected'}
                  />
                  {(parsed.problems?.length ?? 0) > 0 && (<div><Typography.Title level={5} className="elig-section-title">Errors</Typography.Title><ul className="elig-list">{parsed.problems!.map((p, i) => <li key={i}>{p}</li>)}</ul></div>)}
                  <Descriptions
                    size="small" colon={false} column={{ xs: 1, sm: 2 }}
                    items={[
                      { key: 'status', label: 'Result', children: parsed.group?.statusLabel || 'Not stated' },
                      { key: 'counts', label: 'Messages accepted', children: `${parsed.group?.accepted ?? 0} of ${parsed.group?.received ?? parsed.group?.included ?? 0}` },
                    ]}
                  />
                </>
              )}
              {result.kind === 'TA1' && (
                <>
                  <Result
                    className="elig-ack" status={parsed.accepted ? 'success' : 'error'}
                    title={parsed.accepted ? 'Accepted' : 'Rejected'}
                  />
                  <Descriptions
                    size="small" colon={false} column={{ xs: 1, sm: 2 }}
                    items={[
                      { key: 'status', label: 'Result', children: parsed.statusLabel || 'Not stated' },
                      { key: 'note', label: 'Reason', children: parsed.note || 'None' },
                      { key: 'control', label: 'Control number', children: parsed.controlNumber || '—' },
                      { key: 'date', label: 'Date', children: formatDate(parsed.date) || '—' },
                    ]}
                  />
                </>
              )}
              {parsed.envelope && (
                <Descriptions
                  size="small" colon={false} column={{ xs: 1, sm: 2 }} className="elig-audit"
                  items={[
                    { key: 'from', label: 'Sender', children: parsed.envelope.senderId || '—' },
                    { key: 'to', label: 'Receiver', children: parsed.envelope.receiverId || '—' },
                    { key: 'date', label: 'Date', children: formatDate(parsed.envelope.date) || '—' },
                    { key: 'usage', label: 'Mode', children: parsed.envelope.usage === 'T' ? 'Test' : parsed.envelope.usage === 'P' ? 'Production' : 'Not stated' },
                  ]}
                />
              )}
            </div>
          )}
        </Card>
      </Col>
    </Row>
  );
}
