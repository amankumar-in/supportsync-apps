// Everything a person comes to a member to do, behind one button in the head: it is there on every place of the member, so nobody has to know first where a thing is kept.
// What needs only a few answers opens over the page that is open (a contact, a task, a sticky note); the rest opens its place with its window (lib/asked.ts).
import type { ReactElement } from 'react';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { memberAddress, type MemberPlace } from '../../lib/member-places';
import { ActionMenu } from '../../ui/ActionMenu';
import { useCase } from './case';

export function AddMenu({ member, name, on, children }: { /** The button that opens it. */ children: ReactElement<{ onClick?: () => void }>; member: RecordRow; /** What the member is called. */ name: string; on: (what: 'contact' | 'task' | 'sticky' | 'stay' | 'message' | 'visit' | 'allergy' | 'vitals' | 'medicine') => void }) {
  const { can } = useMeta(); const ep = useCase(member.id).data?.episode; const id = String(member.id); const about = `member=${id}${ep ? `&episode=${ep.id}` : ''}`;
  const at = (place: MemberPlace, what: string) => `${memberAddress(id, place)}&add=${what}`;
  return (
    <ActionMenu title={`Add for ${name}`} ask={`What do you want to do with ${name}?`} groups={[
      { title: 'Talk', items: [
        can('outreach_attempt.create') && { key: 'contact', icon: 'note', label: 'Log a call or contact', words: 'outreach attempt reached voicemail text email', run: () => on('contact') },
        can('conversation.view') && { key: 'message', icon: 'chat', label: 'Send a message', words: 'text sms email write', run: () => on('message') },
        can('calendar_event.create') && { key: 'visit', icon: 'calendar', label: 'Book visit', words: 'appointment schedule home video', run: () => on('visit') },
      ] },
      { title: 'Write', items: [
        can('note.create') && { key: 'note', icon: 'edit', label: 'Write note', words: 'progress service soap', to: `/notes/new?${about}` },
        can('form_response.create') && { key: 'form', icon: 'assessment', label: 'Start an assessment or form', words: 'screening phq gad questionnaire', to: at('assessments', 'form') },
        can('care_plan.create') && { key: 'plan', icon: 'target', label: 'Start a care plan', words: 'goals', to: `/care-plans/start?${about}` },
        can('task.create') && { key: 'task', icon: 'tasks', label: 'Add a task', words: 'to do reminder', run: () => on('task') },
        { key: 'sticky', icon: 'pin', label: 'Add a sticky note', words: 'alert warning reminder', run: () => on('sticky') },
      ] },
      { title: 'Health and coverage', items: [
        can('diagnosis.create') && { key: 'condition', icon: 'heart', label: 'Add a condition', words: 'diagnosis problem icd illness', to: at('health', 'condition') },
        can('allergy.create') && { key: 'allergy', icon: 'warning', label: 'Add an allergy', words: 'reaction', run: () => on('allergy') },
        can('vital_sign.create') && { key: 'vitals', icon: 'vitals', label: 'Add vital signs', words: 'blood pressure weight temperature pulse', run: () => on('vitals') },
        can('immunization.create') && { key: 'vaccine', icon: 'vaccine', label: 'Add a vaccine', words: 'immunization shot', to: at('health', 'vaccine') },
        can('transition_event.create') && { key: 'stay', icon: 'swap', label: 'Record a hospital stay', words: 'transition discharge emergency admission', run: () => on('stay') },
        can('medication.create') && { key: 'medicine', icon: 'pill', label: 'Add a medicine', words: 'medication drug prescription', run: () => on('medicine') },
        can('clinical_order.create') && { key: 'order', icon: 'flask', label: 'Order a test', words: 'lab imaging result', to: at('orders', 'order') },
        can('coverage.create') && { key: 'coverage', icon: 'shield', label: 'Add coverage', words: 'insurance health plan medicare card', to: at('coverage', 'coverage') },
        can('authorization.create') && { key: 'authorization', icon: 'seal', label: 'Ask the plan for authorization', words: 'approval permission request', to: at('authorization', 'authorization') },
      ] },
      { title: 'Papers and people', items: [
        can('consent.create') && { key: 'consent', icon: 'signature', label: 'Ask for a signature', words: 'consent release ascmi sign', to: at('documents', 'consent') },
        can('document.create') && { key: 'file', icon: 'upload', label: 'Upload a document', words: 'file scan photo', to: at('documents', 'file') },
        can('referral_out.create') && { key: 'refer', icon: 'referrals', label: 'Refer to another service', words: 'referral food housing ride', to: at('referrals', 'refer') },
        can('member_contact.create') && { key: 'person', icon: 'group', label: 'Add family or a helper', words: 'relative emergency contact caregiver doctor', to: at('person', 'person') },
        can('member_address.create') && { key: 'address', icon: 'home', label: 'Add another address', words: 'mailing temporary', to: at('person', 'address') },
      ] },
    ]}>{children}</ActionMenu>
  );
}
