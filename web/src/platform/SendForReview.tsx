// "Send for review" on any record, for the kinds of review an agency added itself (Admin, Review and trainees). An agency without one sees nothing.
import { useQuery } from '@tanstack/react-query';
import { Form } from 'antd';
import { useState, type ReactNode } from 'react';
import { useMeta } from '../lib/meta';
import { Icon } from '../ui/Icon';
import { act } from '../modules/cards/data';
import { Ask } from '../modules/programs/Ask';
import { Choose } from '../ui/Choose';
import { DateInput, UserInput } from './FieldInput';

/** These have a review of their own on their own page. */
const OWN_PAGE = new Set(['note', 'care_plan', 'form_response', 'plan_form', 'review_item', 'task']);
export function useSendForReview(object: string, id: string | undefined): { items: Array<{ key: string; icon: ReactNode; label: string; onClick: () => void }>; dialog: ReactNode } {
  const { can } = useMeta(); const [open, setOpen] = useState(false); const on = Boolean(id) && !OWN_PAGE.has(object) && can('review_item.view');
  const kinds = useQuery({ queryKey: ['review-kinds'], enabled: on, staleTime: 5 * 60_000, queryFn: () => act<{ kinds: Array<{ value: string; label: string }> }>('list_review_kinds', {}) }).data?.kinds ?? [];
  if (!on || !kinds.length) return { items: [], dialog: null };
  return {
    items: [{ key: 'review', icon: <Icon name="send" />, label: 'Send for review', onClick: () => setOpen(true) }],
    dialog: open && (
      <Ask title="Send for review" ok="Send for review" done="Sent for review" onClose={() => setOpen(false)} initial={{ type: kinds.length === 1 ? kinds[0]!.value : undefined }}
        run={(v) => act('send_for_review', { object, record_id: id, type: v.type, reviewer_id: v.reviewer_id ?? null, due_date: v.due_date ?? null })}>
        <Form.Item name="type" label="Review type" rules={[{ required: true, message: 'Review type is required.' }]}><Choose options={kinds} /></Form.Item>
        <Form.Item name="reviewer_id" label="Reviewer" extra="Leave empty to use the reviewer your agency named."><UserInput /></Form.Item>
        <Form.Item name="due_date" label="Due date"><DateInput /></Form.Item>
      </Ask>
    ),
  };
}
