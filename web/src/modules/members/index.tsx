// The member record as one story: a timeline, and the record's many lists grouped into a few sections.
import { registerRecordExtras, registerRecordLayout } from '../registry';
import { TimelineTab } from './TimelineTab';
import '../../styles/members.css';

registerRecordExtras('member', (record) => ({ tabs: [{ key: 'timeline', label: 'Timeline', children: <TimelineTab member={record} /> }] }));

registerRecordLayout('member', [
  { key: 'overview', label: 'Overview', tabs: ['chart-summary', 'timeline'] },
  { key: 'care', label: 'Care', tabs: ['rel-episode-member_id', 'chart-notes', 'chart-assessments', 'chart-care-plan', 'chart-health', 'rel-outreach_attempt-member_id', 'chart-referrals', 'rel-task-member_id'], labels: { 'rel-episode-member_id': 'Episodes', 'chart-assessments': 'Assessments', 'rel-outreach_attempt-member_id': 'Outreach', 'chart-referrals': 'Referrals out' } },
  { key: 'schedule', label: 'Schedule', tabs: ['appointments'] },
  { key: 'coverage', label: 'Coverage', tabs: ['eligibility', 'rel-authorization-member_id'], labels: { eligibility: 'Coverage and eligibility' } },
  { key: 'documents', label: 'Documents', tabs: ['rel-document-member_id', 'chart-consents'] },
  { key: 'billing', label: 'Billing', tabs: ['billing'] },
  { key: 'record', label: 'Record', tabs: ['details', 'rel-referral-member_id', 'rel-member_contact-member_id', 'history'], labels: { 'rel-referral-member_id': 'Incoming referrals' } },
]);
