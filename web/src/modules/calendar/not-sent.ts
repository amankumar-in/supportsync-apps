/** Why a message to a member did not go out, in the words staff see. One list for every calendar screen. */
const WHY: Record<string, string> = {
  no_permission: 'The member has not agreed to this kind of contact.', no_contact_details: 'No phone number or email on file.', safety_hold: 'The member is on a safety hold.', quiet_hours: 'The member’s quiet hours end too late.',
  member_not_found: 'Member record not found.', call_only: 'Call this member. Appointment details are not sent by text or email.', template_incomplete: 'The template needs details this appointment does not have.', exempt: 'Reminders are off for this member.', text_details: 'This template includes the date or time, and the member hasn’t agreed to details by text.', staff_assisted: 'No app: staff-assisted. Their care manager gets a task to tell them.', own_choice: 'The member turned off notices about appointments.', safe_contact: 'Contact details need a safety check first.',
  sending_rules: 'A texting or email rule stops this message.',
  read_only: 'You can’t change this appointment.', started: 'Already started', failed: 'Could not be sent. Try again.',
};
export const notSentText = (reason: string | null | undefined, why?: string | null) => (reason === 'sending_rules' && why ? why : WHY[reason ?? ''] ?? 'Not sent');
