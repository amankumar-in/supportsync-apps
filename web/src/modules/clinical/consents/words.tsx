// What a consent says, in the words of a person who reads it for the first time: what it allows, how it stands and until when.
import { formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Status, type Tone } from '../../../ui/Page';
import { usePickLabel } from '../shared';
import { day, daysUntil, isAscmiType, PERMISSION_LABEL, type ConsentRow } from './data';

const TONE: Record<string, Tone> = { active: 'good', expiring: 'warn', expired: 'bad', revoked: 'bad', declined: 'warn' };
export function ConsentStatus({ value }: { value: string }) { const { option } = useMeta(); return <Status tone={TONE[value] ?? 'none'}>{option('consent_status', value)?.label ?? value}</Status>; }
export const isLive = (c: { status: string }) => c.status === 'active' || c.status === 'expiring';

/** What a paper of a kind is for. A kind the agency added itself says nothing here. */
export const ALLOWS: Record<string, string> = {
  privacy_notice: 'Tells how the agency uses and protects health information.', services: 'Allows the agency to give its services.', telehealth_video: 'Allows visits by video.', telehealth_audio: 'Allows visits by phone.',
  recording: 'Allows calls and visits to be recorded.', ai_assistance: 'Allows AI to help write notes.', text_messaging: 'Allows text messages.', photo: 'Allows photos.', medication_history: 'Allows the list of medicines to be asked from pharmacies.',
  part2_own: 'Allows substance use treatment information to be shared.', electronic_records: 'Allows papers to be signed and sent electronically.',
};
/** The name of a kind as a person says it. */
export function useConsentName() { const label = usePickLabel(); return (type: string | null | undefined) => (isAscmiType(type) ? 'Data-sharing consent (ASCMI)' : label('consent_type', type)); }

export const contactWords = (c: { contact_choice: string | null; contact_phone: string | null }) => (c.contact_choice ? `${c.contact_choice}${c.contact_phone && c.contact_choice !== 'No' ? `, ${formatPhone(c.contact_phone)}` : ''}` : 'No answer');
const low = (t: string) => t.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
/** Yes and no in one line: "Yes to housing information. No to HIV test results." */
export function useAllows() {
  const label = usePickLabel();
  return (c: ConsentRow): string => {
    if (c.declined) return `Declined${c.declined_on ? ` ${formatDate(c.declined_on)}` : ''}`;
    if (c.type === 'part2_own') return `${PERMISSION_LABEL.SUD_PART2}: ${c.choices?.SUD_PART2 === 'Yes' ? 'yes' : 'no'}`;
    if (isAscmiType(c.type) && c.choices) {
      const of = (yes: boolean) => Object.entries(c.choices!).filter(([, v]) => (v === 'Yes') === yes).map(([k]) => low(PERMISSION_LABEL[k] ?? k)); const yes = of(true); const no = of(false);
      if (c.status === 'revoked') return 'Taken back. Every yes now counts as no';
      return [yes.length && `Yes to ${yes.join(', ')}`, no.length && `No to ${no.join(', ')}`].filter(Boolean).join('. ') + (c.contact_choice ? `. Text or phone contact: ${low(contactWords(c))}` : '');
    }
    if (c.type === 'release_of_information') return `${(c.categories ?? []).map((k) => label('disclosure_category', k)).join(', ')}${c.recipient_name ? ` to ${c.recipient_name}` : ''}`;
    return c.title || ALLOWS[c.type] || '';
  };
}
/** Until when: a day, an event or no end. */
export function untilWords(c: { expires_on?: string | null; expiry_event?: string | null; status: string }, today: string): string {
  const ends = day(c.expires_on); if (!ends) return c.expiry_event ? `Until ${low(c.expiry_event)}` : 'No end date';
  const left = daysUntil(ends, today) ?? 0; if (!isLive(c)) return `Ended ${formatDate(ends)}`;
  return c.status === 'expiring' ? (left <= 0 ? 'Ends today' : left === 1 ? 'Ends tomorrow' : `Ends in ${left} days`) : `Until ${formatDate(ends)}`;
}
export function PermissionAnswer({ value }: { value: string | undefined }) { return <Status tone={value === 'Yes' ? 'good' : 'none'}>{value ?? 'No answer'}</Status>; }
