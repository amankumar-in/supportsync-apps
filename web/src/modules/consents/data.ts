// Shapes of the consent actions (api/src/modules/consents), and the reads the screens share.
import type { Group } from '../documents/merge/model';
import type { Tone } from '../../ui/Page';
import { useQuery } from '@tanstack/react-query';
import { act } from '../cards/data';

export type FormLanguage = 'english' | 'spanish';
export type WordingStatus = 'missing' | 'draft' | 'changed' | 'approved';
export interface Question { key: string; text: string; answers: string[]; yes: number; consent_type?: string | null }
export interface Wording { status: WordingStatus; source: string | null; translator_name: string | null; translator_qualification: string | null; publication: string | null; approved_by: string | null; approved_on: string | null }
interface FormFacts { key: string; state: boolean; name: string; number: string | null; edition: string | null; consent_type: string; valid_months: number | null; active: boolean; version: number | null; verbal_allowed: boolean; wording_source: string | null; questions: Question[]; check_answer: number | null }
export interface FormRow extends FormFacts { ready: boolean; wording: Record<FormLanguage, Wording & { blanks: string[] }> }
export interface Entry { key: string; label: string; text: string; long?: boolean }
export interface Blank { blank: string; label: string; date: boolean; line: string; start: string; known: boolean }
export interface FormView { form: FormFacts & { entries: Entry[]; wording: Record<FormLanguage, Wording & { texts: Record<string, string> }> }; blanks: Record<FormLanguage, Blank[]> }

export const useForms = (enabled = true) => useQuery({ queryKey: ['consent-forms'], enabled, queryFn: () => act<{ forms: FormRow[]; starters: string[] }>('list_consent_forms', {}) });
export const useForm1 = (key: string) => useQuery({ queryKey: ['consent-forms', key], queryFn: () => act<FormView>('get_consent_form', { form_key: key }) });

export interface Criteria { managed_care: boolean; bh_services: boolean; ji_prerelease: boolean }
export interface WaitingConsent { id: string; number: string; title: string; document_id: string; form_key: string; status: string; sent_at: string | null; signer_id: string; signer_name: string; wants_paper: boolean; staff_explain_needed: boolean }
export interface OptionForm { key: string; name: string; number: string | null; consent_type: string; types: string[]; state: boolean; on_file: boolean; expected: boolean; /** The state's form is offered first when somebody asks for a release. */ default_release?: boolean; waiting: WaitingConsent | null; languages: Record<FormLanguage, { problem: string | null; approved: boolean; blanks: string[] }> }
export interface OptionSigner { kind: 'member' | 'helper'; name: string; email?: string | null; phone?: string | null; contact_id?: string | null; relationship?: string | null; own_part2?: boolean; basis?: string | null; blocked?: string | null; /** A child under 12, who signs the sharing form beside the parent. */ signs_too?: boolean }
export interface ConsentOptions {
  member: { id: string; name: string; phone: string | null; email: string | null; language: FormLanguage; other_language: boolean; interpreter_needed: boolean };
  safety_hold: boolean; member_only: string | null; /** A safety hold on a child leaves nobody who may sign: one sentence with the next step. */ nobody: string | null; own_contact: { problem: string | null; note: string | null } | null; child_treatment: { ask: boolean; on_file: string | null }; agreement: { state: 'given' | 'withdrawn' | 'none'; on: string | null }; forms: OptionForm[]; waiting: WaitingConsent[]; criteria: Criteria | null; signers: OptionSigner[];
}
export const useConsentOptions = (memberId: string | undefined, enabled = true) => useQuery({ queryKey: ['consent-options', memberId], enabled: Boolean(memberId) && enabled, queryFn: () => act<ConsentOptions>('get_consent_options', { member_id: memberId! }) });
export interface SentConsents { requests: Array<{ id: string; number: string; form: string; language: FormLanguage }>; sign_path: string | null; link: string | null; delivered: boolean; /** Why nothing was sent, with the other ways to sign. */ refused?: string | null }

export const LANGUAGE_NAME: Record<FormLanguage, string> = { english: 'English', spanish: 'Spanish' };
export const STATUS_TAG: Record<WordingStatus, { label: string; tone: Tone }> = { missing: { label: 'No translation', tone: 'none' }, draft: { label: 'Not approved', tone: 'warn' }, changed: { label: 'Changed since approval', tone: 'warn' }, approved: { label: 'Approved', tone: 'good' } };
/** The fields a consent form may print. */
export const CONSENT_FIELDS: Group[] = [
  { key: 'agency', label: 'Your agency', fields: [{ path: 'agency.name', label: 'Name' }, { path: 'agency.phone', label: 'Phone' }, { path: 'agency.address', label: 'Full address' }, { path: 'agency.mailing_address', label: 'Mailing address' }, { path: 'agency.fax', label: 'Fax' }, { path: 'agency.website', label: 'Website' }] },
  { key: 'member', label: 'Member', fields: [{ path: 'member.full_name', label: 'Full name' }, { path: 'member.date_of_birth | date', label: 'Date of birth' }] },
];
