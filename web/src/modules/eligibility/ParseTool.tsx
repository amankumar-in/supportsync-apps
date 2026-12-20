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
  '271': 'An eligibility answer (271)',
  '999': 'An acknowledgment (999): it says whether a message was well formed. It says nothing about the member.',
  TA1: 'An envelope acknowledgment (TA1): it says whether the outer wrapper of a message was accepted. It says nothing about the member.',
};

export function ParseTool() {
  const { can } = useMeta();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<ParseResult | null>(null);

  const read = async () => {
    setProblem(null);
    if (text.trim().length < 20) { setProblem('Paste the whole message first. It usually starts with ISA.'); return; }
    setBusy(true);
    try { setResult(await api<ParseResult>('/api/eligibility/parse', { json: { x12: text.trim() } })); }
    catch (error) { setResult(null); setProblem(errorText(error, 'This message could not be read.')); }
    finally { setBusy(false); }
  };

  if (!can('eligibility.run')) return <Alert type="info" showIcon title="Your role cannot use this tool" description="Reading pasted messages needs permission to run eligibility checks." />;
  const parsed = result?.parsed;
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={9}>
        <Card title="Read a pasted message" className="elig-card">
          <Typography.Paragraph type="secondary">
            When a payer’s portal gives you raw text that starts with <code>ISA</code>, paste it here to see what it says. Nothing is saved and no check is recorded.
          </Typography.Paragraph>
          <label htmlFor="elig-paste" className="ss-sr-only">Message text</label>
          <Input.TextArea
            id="elig-paste" className="elig-paste" autoSize={{ minRows: 8, maxRows: 18 }} maxLength={500000} spellCheck={false} placeholder="ISA*00*          *00*          *ZZ*…" value={text}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void read(); }}
          />
          {problem && <Alert type="error" showIcon className="ss-gap-top" title={problem} role="alert" />}
          <div className="elig-paste-actions">
            <Button type="primary" icon={<FileSearchOutlined />} loading={busy} onClick={() => void read()}>Explain this message</Button>
            <Button icon={<ClearOutlined />} disabled={!text && !result} onClick={() => { setText(''); setResult(null); setProblem(null); }}>Clear</Button>
          </div>
        </Card>
      </Col>
      <Col xs={24} xl={15}>
        <Card className="elig-card">
          {!result || !parsed ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="The explanation appears here" /> : (
            <div className="elig-stack">
              <Alert type="info" showIcon title={KIND_WORDS[result.kind]} description="Read from the text you pasted. It is not saved and does not update any member’s coverage." />
              {result.kind === '271' && result.summary && <ResultCard data={{ check: null, summary: result.summary }} />}
              {result.kind === '271' && (parsed.structureIssues?.length ?? 0) > 0 && (
                <Alert type="warning" showIcon title="The message has small problems, but it could still be read" description={<ul className="elig-list">{parsed.structureIssues!.map((issue, i) => <li key={i}>{issue}</li>)}</ul>} />
              )}
              {result.kind === '999' && (
                <>
                  <Result
                    className="elig-ack" status={parsed.accepted ? 'success' : 'error'}
                    title={parsed.accepted ? 'The message was accepted' : 'The message was rejected'}
                    subTitle={parsed.accepted ? 'The payer could read what was sent. The eligibility answer comes in a separate message.' : 'The payer could not read what was sent, so there is no eligibility answer. Nothing is known about the member’s coverage.'}
                  />
                  {(parsed.problems?.length ?? 0) > 0 && (<div><Typography.Title level={5} className="elig-section-title">What was wrong</Typography.Title><ul className="elig-list">{parsed.problems!.map((p, i) => <li key={i}>{p}</li>)}</ul></div>)}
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
                    title={parsed.accepted ? 'The envelope was accepted' : 'The envelope was rejected'}
                    subTitle={parsed.accepted ? 'The outer wrapper was fine. This says nothing about the member.' : 'The whole message was turned away before anyone read it. Nothing is known about the member’s coverage.'}
                  />
                  <Descriptions
                    size="small" colon={false} column={{ xs: 1, sm: 2 }}
                    items={[
                      { key: 'status', label: 'Result', children: parsed.statusLabel || 'Not stated' },
                      { key: 'note', label: 'Reason given', children: parsed.note || 'None' },
                      { key: 'control', label: 'Control number', children: parsed.controlNumber || 'Not given' },
                      { key: 'date', label: 'Date', children: formatDate(parsed.date) || 'Not given' },
                    ]}
                  />
                </>
              )}
              {parsed.envelope && (
                <Descriptions
                  size="small" colon={false} column={{ xs: 1, sm: 2 }} className="elig-audit"
                  items={[
                    { key: 'from', label: 'Sent by', children: parsed.envelope.senderId || 'Not given' },
                    { key: 'to', label: 'Sent to', children: parsed.envelope.receiverId || 'Not given' },
                    { key: 'date', label: 'Message date', children: formatDate(parsed.envelope.date) || 'Not given' },
                    { key: 'usage', label: 'Marked as', children: parsed.envelope.usage === 'T' ? 'Test' : parsed.envelope.usage === 'P' ? 'Production (real)' : 'Not stated' },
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
