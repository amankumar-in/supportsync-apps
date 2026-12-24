// What the lead form screens share.
export interface Question { key: string; label?: string; required?: boolean; hidden?: boolean; value?: string; param?: string; showIf?: { key: string; value: string }; once?: boolean }
export interface FormConfig {
  kind: 'member' | 'partner' | 'referral'; programs?: string[]; questions: Question[]; heading?: string; intro?: string; thanks?: string; redirectUrl?: string | null; ownerId?: string | null; programId?: string | null; queueId?: string | null; campaignId?: string | null; consentText?: string; privacyNoticeUrl?: string | null; source?: string;
}
export interface LeadForm { id: string; name: string; token: string; active: boolean; submissions: number; created_at: string; config: FormConfig; approval: 'not_needed' | 'approved' | 'needed'; approver: string | null; approved_at: string | null }
export interface FormField { key: string; label: string; type: string; health: boolean; options?: Array<{ value: string; label: string }> }
export interface FormsAnswer { forms: LeadForm[]; fields: Record<'member' | 'partner', FormField[]>; canApprove: boolean }

export const formLink = (token: string) => `${location.origin}/f/${token}`;
const quoted = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
export const embedCode = (f: LeadForm) => `<iframe src="${formLink(f.token)}" title="${quoted(f.name)}" width="100%" height="760" loading="lazy"></iframe>`;
/** A button that opens the form over the page. No script of ours runs on the agency's website. */
export const popupCode = (f: LeadForm) => { const id = `form-${f.token.slice(0, 8)}`; return `<button type="button" onclick="document.getElementById('${id}').showModal()">${quoted(f.config.heading || f.name)}</button>\n<dialog id="${id}"><form method="dialog"><button>Close</button></form><iframe src="${formLink(f.token)}" title="${quoted(f.name)}" width="560" height="680" loading="lazy"></iframe></dialog>`; };

export const STARTERS: Record<FormConfig['kind'], { name: string; config: FormConfig }> = {
  member: { name: 'Contact us', config: { kind: 'member', heading: 'Ask about our services', intro: 'Tell us how to reach you and someone from our team will call you back.', thanks: 'Thank you. We will contact you soon.', questions: [{ key: 'last_name' }, { key: 'phone' }, { key: 'email' }, { key: 'preferred_contact' }, { key: 'language' }] } },
  referral: { name: 'Referral form', config: { kind: 'referral', heading: 'Ask for help or refer someone', intro: '', thanks: '', programs: [], questions: [] } },
  partner: { name: 'Partner inquiry', config: { kind: 'partner', heading: 'Work with us', intro: '', thanks: 'Thank you. We will contact you soon.', questions: [{ key: 'last_name', required: true }, { key: 'company', required: true }, { key: 'job_title' }, { key: 'phone' }, { key: 'email', required: true }, { key: 'need', label: 'Message' }] } },
};
