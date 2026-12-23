// The words every letter about a member's records must carry: whom to call at the agency, and how to complain.
// Law: 45 CFR 164.524(d)(2)(iii), 164.526(d)(1)(iv) and 164.528: the name or title and phone number of the person at the agency, and the Secretary of Health and Human Services.
// Address and phone of the Office for Civil Rights: hhs.gov, "Contact the Office for Civil Rights", read on 2026-12-23.
import type { Ctx } from '../../lib/context.js';
import { phoneText } from '../../lib/words.js';
import { personName } from './flow.js';
import { officerFor } from './settings.js';

export const CIVIL_RIGHTS = 'U.S. Department of Health and Human Services, Office for Civil Rights, 200 Independence Avenue SW, Room 509F, HHH Building, Washington, DC 20201, (800) 368-1019, TDD (800) 537-7697';

/** "Pat Lee, Privacy Officer, (805) 555-0100". An agency without a phone number on its profile leaves a gap that must be filled before the letter goes. */
export async function rightsContact(ctx: Ctx): Promise<string> {
  const name = await personName(await officerFor(ctx.agency.id));
  return [name, 'Privacy Officer', ctx.agency.phone ? phoneText(ctx.agency.phone) : '[Phone number]'].filter(Boolean).join(', ');
}
export const complaintText = (contact: string, agency: string) =>
  `If you have questions or want to file a complaint with us, contact ${contact}, ${agency}. You can also file a complaint with the ${CIVIL_RIGHTS}. We will not treat you differently because you file a complaint.`;
