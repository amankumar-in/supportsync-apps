// The public form an agency links from its website, shows inside it or opens over it. No sign-in; nothing about the agency's records is exposed,
// and nothing of another company is loaded.
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, ConfigProvider, Form, Input, Skeleton } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { solving, type Challenge } from '../lib/challenge';
import { LeadFormFields, type AskedQuestion } from '../modules/crm/LeadFormFields';
import { buildTheme } from '../theme';
import { Nothing, Notice } from '../ui/Page';
import '../styles/crm.css';

interface PublicForm { agency: string; primaryColor: string | null; kind: 'member' | 'partner'; heading: string | null; intro: string | null; thanks: string | null; redirectUrl: string | null; consentText: string; privacyNoticeUrl: string | null; questions: AskedQuestion[]; challenge: Challenge }

/** Which questions this device answered on this form before. Only their names are kept, never an answer. */
const remembered = (token: string): string[] => { try { const v = JSON.parse(localStorage.getItem(`supportsync.form.${token}`) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } };

export function PublicLeadFormPage() {
  const { token = '' } = useParams(); const [params] = useSearchParams(); const [form] = Form.useForm();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['public-form', token], queryFn: () => api<PublicForm>(`/api/public/lead-forms/${token}`), retry: false });
  const [done, setDone] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [before] = useState(() => remembered(token));
  // Worked out while the visitor is typing. One that ran out, or was used by a try that was refused, is replaced.
  const sum = useRef<ReturnType<typeof solving> | null>(null); useEffect(() => { if (data && !sum.current) sum.current = solving(data.challenge); }, [data]);
  if (isLoading) return <main className="crm-public"><Skeleton active /></main>;
  if (error || !data) return <main className="crm-public">{error instanceof ApiError && error.status === 404 ? <Nothing title="This form is not available" /> : <Nothing title="The form could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} />}</main>;
  const questions = data.questions.filter((q) => !(q.once && before.includes(q.key)));
  const submit = async (values: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    const hidden = Object.fromEntries(data.questions.filter((q) => q.hidden && q.param && params.get(q.param)).map((q) => [q.key, params.get(q.param!)]));
    try {
      const send = async () => api(`/api/public/lead-forms/${token}`, { json: { ...values, ...hidden, answered: before, challenge: await sum.current } });
      try { await send(); } catch (e) { if (!(e instanceof ApiError) || e.code !== 'challenge') throw e; sum.current = solving((await api<PublicForm>(`/api/public/lead-forms/${token}`)).challenge); await send(); }
      const answered = data.questions.filter((q) => q.once && values[q.key] !== undefined && values[q.key] !== null && values[q.key] !== '').map((q) => q.key);
      if (answered.length) try { localStorage.setItem(`supportsync.form.${token}`, JSON.stringify([...new Set([...before, ...answered])])); } catch { /* a browser that keeps nothing asks again */ }
      // Inside the agency's own page the whole window goes there, not only the frame.
      if (data.redirectUrl) { window.open(data.redirectUrl, '_top'); return; }
      setDone(true);
    } catch (e) {
      const fields = e instanceof ApiError ? (e.fields ?? []).filter((f) => f.path === 'first_name' || f.path === 'consent' || questions.some((q) => q.key === f.path)) : [];
      if (fields.length) { form.setFields(fields.map((f) => ({ name: f.path, errors: [f.message] }))); form.scrollToField(fields[0]!.path); } else setProblem(e instanceof ApiError ? e.message : 'Could not send. Try again.');
    } finally { setBusy(false); }
  };
  return (
    <ConfigProvider theme={buildTheme(data.primaryColor ?? undefined, false, false)}>
      <main className="crm-public">
        <p>{data.agency}</p>
        {done ? <h1 role="status">{data.thanks || 'Thank you. We will contact you soon.'}</h1> : (
          <>
            <h1>{data.heading || 'Contact us'}</h1>
            {data.intro && <p className="crm-public-intro">{data.intro}</p>}
            <p>{data.kind === 'partner' ? 'Do not include details about a client or patient.' : 'Do not include medical details. In an emergency, call 911.'}</p>
            <Form form={form} layout="vertical" onFinish={(v: Record<string, unknown>) => void submit(v)} requiredMark="optional" scrollToFirstError>
              <LeadFormFields questions={questions} />
              <Form.Item name="website" className="ss-honeypot" aria-hidden><Input tabIndex={-1} autoComplete="off" /></Form.Item>
              <Form.Item name="consent" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Consent is required.'))) }]}><Checkbox>{data.consentText}</Checkbox></Form.Item>
              {data.privacyNoticeUrl && <p><a href={data.privacyNoticeUrl} target="_blank" rel="noreferrer">Privacy notice</a></p>}
              <Notice of={[problem && { tone: 'bad', title: problem }]} />
              <Button type="primary" htmlType="submit" block size="large" loading={busy}>Send</Button>
            </Form>
          </>
        )}
      </main>
    </ConfigProvider>
  );
}
