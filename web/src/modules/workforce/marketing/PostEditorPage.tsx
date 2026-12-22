// Post editor: writing, the automatic check, approval by a second person, manual publishing and history.
// Follows Hootsuite Composer and Buffer's post editor with approval workflows (draft, submit for approval, approve or return, publish).
import { CheckCircleOutlined, CopyOutlined, EllipsisOutlined, LinkOutlined, SaveOutlined, SendOutlined, WarningFilled } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Dropdown, Form, Input, Select, Space, Tag, Timeline, Tooltip, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DateInput, PicklistInput } from '../../../platform/FieldInput';
import {
  assetProblems, CHANNEL_LIMITS, checkDraft, consentWhy, decideFinding, mkt, postAction, useDebounced, useMarketingAccess, useMarketingRefresh, usePostDetail,
  type CheckInput, type Finding, type HistoryEntry, type PostDetail,
} from './data';
import { ActionDialog, AssetImage, errorText, LoadError, Loaded, MarketingFrame, NoAccess, PickTag, usePickLabel, type ActionRequest } from './shared';

const FINAL = ['published', 'withdrawn'];
const EDITABLE_KEYS = ['title', 'audience', 'channels', 'language', 'content_type', 'scheduled_at', 'body', 'asset_id', 'image_name', 'image_alt', 'is_client_story', 'shows_real_person', 'consent_id', 'uses_partner_logo', 'logo_permission_on_file', 'machine_translated', 'internal_notes'] as const;
type Values = Record<(typeof EDITABLE_KEYS)[number], unknown>;
const CLASS_TAG: Record<Finding['class'], { label: string; color: string }> = { block: { label: 'Must fix', color: 'red' }, counsel: { label: 'Counsel decision', color: 'gold' }, advise: { label: 'Consider', color: 'blue' } };
const ACTION_WORDS: Record<string, string> = {
  sent_for_approval: 'Submitted for approval', sent_for_counsel_review: 'Submitted for counsel review', approved: 'Approved', approval_confirmed_again: 'Approval confirmed again', changes_requested: 'Returned for changes',
  counsel_decision: 'Counsel decision recorded', published_manually: 'Marked as published', withdrawn: 'Withdrawn', held_consent_revoked: 'Held: consent revoked',
};

const initialOf = (post: RecordRow): Values => Object.fromEntries(EDITABLE_KEYS.map((k) => {
  const v = post[k];
  return [k, k === 'channels' ? (Array.isArray(v) ? v : []) : (k === 'is_client_story' || k === 'shows_real_person' || k === 'uses_partner_logo' || k === 'logo_permission_on_file' || k === 'machine_translated') ? v === true : v ?? null];
})) as Values;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function PostEditorPage() {
  const { id } = useParams();
  const access = useMarketingAccess();
  const detail = usePostDetail(id);
  if (!access.posts) return <NoAccess what="view marketing posts" />;
  return (
    <MarketingFrame title={detail.data ? String(detail.data.post.title ?? 'Post') : 'Post'} tag={detail.data && <PickTag list="marketing_post_status" value={detail.data.post.status} />}>
      <Loaded query={detail} rows={8} title="Could not load this post">{(d) => <Editor key={d.post.id} detail={d} />}</Loaded>
    </MarketingFrame>
  );
}

function Editor({ detail }: { detail: PostDetail }) {
  const { post } = detail;
  const status = String(post.status);
  const navigate = useNavigate();
  const { message } = App.useApp();
  const { can, personName } = useMeta();
  const access = useMarketingAccess();
  const refresh = useMarketingRefresh();
  const pickLabel = usePickLabel();
  const [form] = Form.useForm<Values>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [request, setRequest] = useState<ActionRequest | null>(null);
  const initial = useMemo(() => initialOf(post), [post]);
  useEffect(() => { form.setFieldsValue(initial); }, [form, initial]);
  const watched = Form.useWatch([], { form, preserve: true }) as Values | undefined;
  const values: Values = watched && Object.keys(watched).length ? { ...initial, ...watched } : initial;
  const dirty = EDITABLE_KEYS.some((k) => !same(k === 'channels' ? [...((values[k] as string[]) ?? [])].sort() : values[k], k === 'channels' ? [...(initial[k] as string[])].sort() : initial[k]));
  const locked = FINAL.includes(status) || !detail.can.edit;
  const today = agencyToday();

  const assets = useRecords('marketing_asset', { filters: [{ field: 'kind', op: 'eq', value: 'image' }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }, can('marketing_asset.view'));
  const consents = useRecords('marketing_consent', { sort: [{ field: 'number', dir: 'desc' }], pageSize: 200 }, can('marketing_consent.view'));
  const consentMap = useMemo(() => new Map((consents.data?.records ?? []).map((c) => [c.id, c])), [consents.data]);
  const assetList = assets.data?.records ?? [];
  const selectedAsset = assetList.find((a) => a.id === values.asset_id);
  const selectedProblems = selectedAsset ? assetProblems(selectedAsset, consentMap, today) : [];

  const checkInput: CheckInput = {
    body: String(values.body ?? ''), title: (values.title as string) ?? null, audience: (values.audience as string) ?? null, channels: (values.channels as string[]) ?? [], image_name: (values.image_name as string) ?? null, image_alt: (values.image_alt as string) ?? null,
    is_client_story: values.is_client_story === true, shows_real_person: values.shows_real_person === true, uses_partner_logo: values.uses_partner_logo === true, logo_permission_on_file: values.logo_permission_on_file === true, consent_id: (values.consent_id as string) ?? null,
  };
  const debounced = useDebounced(JSON.stringify(checkInput), 600);
  const live = useQuery({ queryKey: ['marketing', 'check', debounced], queryFn: () => checkDraft(JSON.parse(debounced) as CheckInput), enabled: !FINAL.includes(status), placeholderData: keepPreviousData, retry: false });
  const useStored = FINAL.includes(status) || (!dirty && Boolean(post.checked_at) && !detail.check_is_stale);
  const shown: Finding[] = useStored ? detail.findings : live.data?.findings ?? [];
  const summary = useStored ? detail.check_summary : live.data?.summary ?? null;

  const payload = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const k of EDITABLE_KEYS) {
      const next = values[k] === '' ? null : values[k];
      const prev = initial[k];
      if (k === 'channels' ? !same([...((next as string[]) ?? [])].sort(), [...((prev as string[]) ?? [])].sort()) : !same(next, prev)) out[k] = next;
    }
    return out;
  };
  const save = async (): Promise<boolean> => {
    try { await form.validateFields(); } catch { return false; }
    const changes = payload();
    if (!Object.keys(changes).length) return true;
    setError(null);
    try {
      await api<RecordRow>(`/api/o/marketing_post/${post.id}`, { method: 'PATCH', json: { ...changes, _version: post.updated_at } });
      refresh();
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.fields.length) form.setFields(e.fields.filter((f) => (EDITABLE_KEYS as readonly string[]).includes(f.path)).map((f) => ({ name: f.path as keyof Values, errors: [f.message.replace(/^[^:]+:\s*/, '').replace(/^./, (c) => c.toUpperCase())] })));
      setError(errorText(e));
      return false;
    }
  };
  const run = async (key: string, work: () => Promise<unknown>, done?: string) => {
    setBusy(key); setError(null);
    try { await work(); refresh(); if (done) void message.success(done); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(null); }
  };
  const onSave = async () => {
    setBusy('save');
    const ok = await save();
    setBusy(null);
    if (ok) void message.success('Post saved');
  };
  const onSubmit = async () => {
    setBusy('submit'); setError(null);
    try {
      if (dirty && !(await save())) return;
      await postAction(post.id, 'submit');
      refresh(); void message.success('Submitted for approval');
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(null); }
  };

  const approve = () => setRequest({
    title: 'Approve post', okText: 'Approve',
    intro: undefined,
    body: detail.approval.problems.length ? <Alert type="warning" showIcon className="ss-gap-bottom" title="Before this post can be approved" description={<ul className="wf-mkt-list">{detail.approval.problems.map((p) => <li key={p}>{p}</li>)}</ul>} /> : null,
    fields: [{ name: 'confirm', label: 'I have read this post and I am responsible for it', kind: 'checkbox', required: true }],
    onSubmit: async () => { await postAction(post.id, 'approve', { confirm: true }); refresh(); void message.success('Post approved'); },
  });
  const returnPost = () => setRequest({
    title: 'Return post', okText: 'Return', fields: [{ name: 'note', label: 'Changes needed', kind: 'textarea', required: true }],
    onSubmit: async (v) => { await postAction(post.id, 'request-changes', { note: String(v.note).trim() }); refresh(); void message.success('Post returned'); },
  });
  const publish = () => setRequest({
    title: 'Mark as published', okText: 'Mark as published', fields: [{ name: 'link', label: 'Post link', kind: 'url', required: true, placeholder: 'https://' }],
    onSubmit: async (v) => { await postAction(post.id, 'publish-manual', { link: String(v.link).trim() }); refresh(); void message.success('Post marked as published'); },
  });
  const withdraw = () => setRequest({
    title: 'Withdraw post', okText: 'Withdraw', danger: true, fields: [{ name: 'reason', label: 'Reason', kind: 'textarea', required: true }],
    onSubmit: async (v) => { await postAction(post.id, 'withdraw', { reason: String(v.reason).trim() }); refresh(); void message.success('Post withdrawn'); },
  });
  const decide = (f: Finding) => setRequest({
    title: `Counsel decision: ${f.title}`, okText: 'Record decision',
    fields: [
      { name: 'outcome', label: 'Decision', kind: 'select', required: true, options: [{ value: 'cleared', label: 'May be used' }, { value: 'change_required', label: 'Must change' }] },
      { name: 'note', label: 'Decided by and reason', kind: 'textarea', required: true },
    ],
    onSubmit: async (v) => { await decideFinding(post.id, f.key, { outcome: v.outcome as 'cleared' | 'change_required', note: String(v.note).trim() }); refresh(); void message.success('Decision recorded'); },
  });
  const copy = () => run('copy', async () => { const copy = await postAction<RecordRow>(post.id, 'copy'); navigate(mkt.post(copy.id)); }, 'Copied to a new draft');

  const canSubmit = access.manage && ['draft', 'needs_changes'].includes(status);
  const canApprove = access.approve && ['pending_approval', 'counsel_review', 'approved'].includes(status);
  const canReturn = access.approve && ['pending_approval', 'counsel_review', 'approved'].includes(status);
  const canPublish = access.manage && status === 'approved';
  const canWithdraw = access.manage && status !== 'withdrawn';
  const needSave = dirty ? 'Save your changes first' : undefined;
  const history = ((Array.isArray(post.history) ? post.history : []) as HistoryEntry[]).slice().reverse();
  const menu = [
    ...(canWithdraw ? [{ key: 'withdraw', label: 'Withdraw', danger: true, onClick: withdraw }] : []),
    ...(access.manage ? [{ key: 'copy', label: 'Copy as new post', icon: <CopyOutlined />, onClick: () => void copy() }] : []),
  ];

  return (
    <div className="wf-mkt-editor">
      <div className="wf-mkt-actionbar">
        <Space wrap>
          {!locked && <Button type={dirty ? 'primary' : 'default'} icon={<SaveOutlined />} disabled={!dirty} loading={busy === 'save'} onClick={() => void onSave()}>Save</Button>}
          {canSubmit && <Button type={dirty ? 'default' : 'primary'} icon={<SendOutlined />} loading={busy === 'submit'} onClick={() => void onSubmit()}>Submit for approval</Button>}
          {canApprove && <Tooltip title={needSave}><Button type="primary" icon={<CheckCircleOutlined />} disabled={dirty} onClick={approve}>Approve</Button></Tooltip>}
          {canReturn && <Tooltip title={needSave}><Button disabled={dirty} onClick={returnPost}>Return</Button></Tooltip>}
          {canPublish && <Tooltip title={needSave}><Button type="primary" icon={<LinkOutlined />} disabled={dirty} onClick={publish}>Mark as published</Button></Tooltip>}
          {menu.length > 0 && <Dropdown menu={{ items: menu }} trigger={['click']}><Button icon={<EllipsisOutlined />} aria-label="More actions" /></Dropdown>}
        </Space>
        <Typography.Text type="secondary" className="wf-mkt-statusline">
          {[post.number, personName(post.drafted_by) && `Author: ${personName(post.drafted_by)}`, post.scheduled_at ? `Planned ${formatDateTime(post.scheduled_at)}` : null, dirty ? 'Unsaved changes' : null].filter(Boolean).join(' · ')}
        </Typography.Text>
      </div>

      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} closable onClose={() => setError(null)} />}
      {status === 'needs_changes' && Boolean(post.changes_requested) && <Alert type="warning" showIcon className="ss-gap-bottom" title="Changes requested" description={String(post.changes_requested)} />}
      {status === 'approved' && <Alert type={detail.approval.is_stale ? 'warning' : 'success'} showIcon className="ss-gap-bottom" title={`Approved by ${personName(post.approved_by) || 'a reviewer'} · ${formatDateTime(post.approved_at)}`}
        description={detail.approval.is_stale ? `This approval is more than ${detail.approval.max_age_days} days old. The approver confirms it again before the post goes out.` : undefined} />}
      {status === 'published' && <Alert type="success" showIcon className="ss-gap-bottom" title={`Published · ${formatDateTime(post.published_at)}`} description={post.published_link ? <a href={String(post.published_link)} target="_blank" rel="noreferrer noopener">{String(post.published_link)}</a> : undefined} />}
      {status === 'withdrawn' && <Alert type="info" showIcon className="ss-gap-bottom" title={`Withdrawn · ${formatDateTime(post.withdrawn_at)}`} description={post.withdrawn_reason ? String(post.withdrawn_reason) : undefined} />}
      {!locked && ['approved', 'pending_approval', 'counsel_review'].includes(status) && <Alert type="info" showIcon className="ss-gap-bottom" title="Changing the text, image, channels or planned day returns this post to draft." />}
      {!FINAL.includes(status) && !detail.can.edit && <Alert type="info" showIcon className="ss-gap-bottom" title="Your role can read this post but not change it" />}

      <div className="wf-mkt-columns">
        <Form form={form} layout="vertical" requiredMark="optional" disabled={locked} className="wf-mkt-form" initialValues={initial}>
          <Card title="Content" size="small" className="wf-mkt-card">
            <Form.Item name="title" label="Title" rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={160} showCount /></Form.Item>
            <Form.Item name="body" label="Post text" className="wf-mkt-body"><Input.TextArea autoSize={{ minRows: 8, maxRows: 24 }} /></Form.Item>
            <ChannelCounts text={String(values.body ?? '')} channels={(values.channels as string[]) ?? []} />
          </Card>
          <Card title="Delivery" size="small" className="wf-mkt-card">
            <div className="wf-mkt-grid">
              <Form.Item name="audience" label="Audience" rules={[{ required: true, message: 'Audience is required.' }]}><PicklistInput picklist="marketing_audience" /></Form.Item>
              <Form.Item name="channels" label="Channel"><PicklistInput picklist="marketing_channel" multiple /></Form.Item>
              <Form.Item name="scheduled_at" label="Planned date"><DateInput showTime /></Form.Item>
              <Form.Item name="language" label="Language"><PicklistInput picklist="marketing_language" /></Form.Item>
              <Form.Item name="content_type" label="Content type"><PicklistInput picklist="marketing_content_type" /></Form.Item>
              <Form.Item name="machine_translated" valuePropName="checked" className="wf-mkt-check"><Checkbox>Machine translated</Checkbox></Form.Item>
            </div>
          </Card>
          <Card title="Image and people" size="small" className="wf-mkt-card">
            <Form.Item label="Image from library">
              <Select aria-label="Image from library" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder={can('marketing_asset.view') ? 'Select an image' : 'Your role cannot open the library'} loading={assets.isLoading} disabled={locked || !can('marketing_asset.view')}
                value={(values.asset_id as string) ?? undefined} notFoundContent="No images in the library"
                options={assetList.map((a) => { const p = assetProblems(a, consentMap, today); return { value: a.id, disabled: p.length > 0 && a.id !== values.asset_id, label: `${String(a.name ?? '')}${p.length ? ` · ${p[0]}` : ''}` }; })}
                onChange={(v) => {
                  const a = assetList.find((x) => x.id === v);
                  form.setFieldsValue({ asset_id: v ?? null, image_name: a ? String(a.file_name ?? a.name ?? '') : null, image_alt: a ? String(a.alt_text ?? '') : null, ...(a?.shows_real_person ? { shows_real_person: true, consent_id: (a.consent_id as string) ?? null } : {}) });
                }} />
            </Form.Item>
            {Boolean(selectedAsset || post.asset_id) && (
              <div className="wf-mkt-picked">
                {(selectedAsset?.file_id || detail.asset?.file_id) && <AssetImage id={String(values.asset_id ?? post.asset_id)} alt={String(values.image_alt ?? '')} large />}
                <div className="wf-mkt-picked-text">
                  <Form.Item name="image_alt" label="Image description"><Input maxLength={300} /></Form.Item>
                  {selectedProblems.length > 0 && <Alert type="warning" showIcon title="This image cannot be used" description={selectedProblems.join('. ')} />}
                  {!selectedAsset && detail.asset && detail.asset.status !== 'approved' && <Alert type="warning" showIcon title="This image cannot be used" description={detail.asset.status === 'retired' ? 'Retired' : 'Not approved yet'} />}
                </div>
              </div>
            )}
            <div className="wf-mkt-checks">
              <Form.Item name="is_client_story" valuePropName="checked"><Checkbox onChange={(e) => { if (e.target.checked) form.setFieldsValue({ shows_real_person: true }); }}>Client story</Checkbox></Form.Item>
              <Form.Item name="shows_real_person" valuePropName="checked"><Checkbox disabled={locked || values.is_client_story === true}>Shows a real person</Checkbox></Form.Item>
              <Form.Item name="uses_partner_logo" valuePropName="checked"><Checkbox>Uses a partner logo</Checkbox></Form.Item>
              {values.uses_partner_logo === true && <Form.Item name="logo_permission_on_file" valuePropName="checked"><Checkbox>Logo permission on file</Checkbox></Form.Item>}
            </div>
            {(values.is_client_story === true || values.shows_real_person === true) && (
              <Form.Item name="consent_id" label="Consent" rules={[{ required: true, message: 'Consent is required.' }]}>
                <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder={can('marketing_consent.view') ? 'Select a consent' : 'Your role cannot open consents'} loading={consents.isLoading} disabled={locked || !can('marketing_consent.view')} notFoundContent="No consents"
                  options={(consents.data?.records ?? []).map((c) => { const why = consentWhy(c, today); return { value: c.id, label: `${String(c.number ?? '')} ${String(c.request_reference ?? '')}${why ? ` · ${why}` : ` · ${pickLabel('marketing_consent_status', c.status)}`}`.trim() }; })} />
              </Form.Item>
            )}
          </Card>
          <Card title="Internal notes" size="small" className="wf-mkt-card">
            <Form.Item name="internal_notes" className="wf-mkt-notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} aria-label="Internal notes" /></Form.Item>
          </Card>
        </Form>

        <aside className="wf-mkt-side">
          <Card title="Automatic check" size="small" className="wf-mkt-card" extra={!useStored && live.isFetching ? <Typography.Text type="secondary">Checking</Typography.Text> : post.checked_at && useStored ? <Typography.Text type="secondary">{formatDateTime(post.checked_at)}</Typography.Text> : null}>
            {!useStored && live.isLoading ? <Typography.Text type="secondary">Checking</Typography.Text>
              : !useStored && live.error ? <LoadError error={live.error} onRetry={() => void live.refetch()} title="Could not run the check" />
              : (
                <>
                  <Typography.Paragraph className="wf-mkt-summary">{summary ?? detail.no_findings_text}</Typography.Paragraph>
                  <ul className="wf-mkt-findings" aria-label="Findings">
                    {shown.map((f) => (
                      <li key={f.key} className={`wf-mkt-finding wf-mkt-finding-${f.class}`}>
                        <div className="wf-mkt-finding-head"><Tag color={CLASS_TAG[f.class].color} variant="filled" icon={f.class === 'block' ? <WarningFilled /> : undefined}>{CLASS_TAG[f.class].label}</Tag><strong>{f.title}</strong></div>
                        <div className="wf-mkt-finding-detail">{f.detail}</div>
                        {f.excerpt && <blockquote className="wf-mkt-excerpt">{f.excerpt}</blockquote>}
                        {f.resolved && <div className="wf-mkt-resolved">{f.resolved.outcome === 'cleared' ? 'May be used' : 'Must change'} · {f.resolved.by_name} · {formatDateTime(f.resolved.at)}<br />{f.resolved.note}</div>}
                        {f.class === 'counsel' && !f.resolved && useStored && access.approve && !FINAL.includes(status) && <Button size="small" onClick={() => decide(f)}>Record decision</Button>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
          </Card>
          {!FINAL.includes(status) && (
            <Card title="Approval" size="small" className="wf-mkt-card">
              <dl className="wf-mkt-facts">
                <dt>Author</dt><dd>{personName(post.drafted_by) || '—'}</dd>
                <dt>Submitted</dt><dd>{post.submitted_at ? `${personName(post.submitted_by)} · ${formatDateTime(post.submitted_at)}` : '—'}</dd>
                <dt>Approved</dt><dd>{post.approved_at ? `${personName(post.approved_by)} · ${formatDateTime(post.approved_at)}` : '—'}</dd>
              </dl>
              {['pending_approval', 'counsel_review', 'approved'].includes(status) && detail.approval.problems.length > 0 && (
                <ul className="wf-mkt-list" aria-label="Before approval">{detail.approval.problems.map((p) => <li key={p}>{p}</li>)}</ul>
              )}
            </Card>
          )}
          <Card title="History" size="small" className="wf-mkt-card">
            <Timeline items={[
              ...history.map((h) => ({ key: `${h.at}-${h.action}`, content: (
                <div><strong>{ACTION_WORDS[h.action] ?? h.action.replace(/_/g, ' ')}</strong><div className="wf-mkt-hist-meta">{h.by_name} · {formatDateTime(h.at)}</div>{(h.note || h.reason || h.finding) && <div>{[h.finding, h.outcome === 'cleared' ? 'May be used' : h.outcome === 'change_required' ? 'Must change' : null, h.note ?? h.reason].filter(Boolean).join(' · ')}</div>}</div>
              ) })),
              { key: 'created', content: <div><strong>Created</strong><div className="wf-mkt-hist-meta">{personName(post.created_by) || personName(post.drafted_by)} · {formatDate(post.created_at)}</div></div> },
            ]} />
          </Card>
        </aside>
      </div>
      <ActionDialog request={request} onClose={() => setRequest(null)} />
    </div>
  );
}

/** Characters used against what each channel allows. */
function ChannelCounts({ text, channels }: { text: string; channels: string[] }) {
  const label = usePickLabel();
  const n = [...text].length;
  if (!channels.length) return <div className="wf-mkt-counts"><Tag variant="filled">{n.toLocaleString('en-US')} characters</Tag></div>;
  return (
    <div className="wf-mkt-counts" aria-label="Character count by channel">
      {channels.map((c) => {
        const limit = CHANNEL_LIMITS[c];
        const over = limit !== undefined && n > limit;
        return <Tag key={c} color={over ? 'red' : undefined} variant="filled">{label('marketing_channel', c)} {n.toLocaleString('en-US')}{limit ? ` / ${limit.toLocaleString('en-US')}` : ''}{over ? ' · over the limit' : ''}</Tag>;
      })}
    </div>
  );
}
