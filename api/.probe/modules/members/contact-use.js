// Where a member can be reached, and whether it may be shown or printed. Every letter, statement, plan form and plan file asks here,
// so that a confidential address, a confidential phone number or a safety hold is kept the same way everywhere.
const text = (v) => String(v ?? '').trim();
export const SAFETY_HOLD_WHY = 'A safety hold is on this member, so contact details are not printed. Write them by hand only if it is safe.';
export const CONFIDENTIAL_ADDRESS_WHY = 'The address is marked confidential, so it is not printed.';
export const CONFIDENTIAL_PHONE_WHY = 'The phone numbers are marked confidential, so they are not printed.';
function addressFrom(m, prefix) {
    const street = text(m[`${prefix}street`]);
    if (!street && !text(m[`${prefix}city`]))
        return null;
    return { street, unit: text(m[`${prefix}unit`]), city: text(m[`${prefix}city`]), state: text(m[`${prefix}state`]), zip: text(m[`${prefix}zip`]), from: prefix ? 'mailing' : 'home' };
}
export function memberReach(member, use) {
    const phone = text(member.phone) || null;
    const phoneAlt = text(member.phone_alt) || null;
    const home = member.no_fixed_address === true ? null : addressFrom(member, '');
    if (use === 'screen')
        return { address: home ?? addressFrom(member, 'mailing_'), phone, phoneAlt };
    const hold = member.safety_hold === true;
    const mailing = addressFrom(member, 'mailing_');
    // A confidential home address is never given. An envelope still goes to the mailing address when there is one.
    const address = hold ? null : use === 'mail' ? mailing ?? (member.confidential_address === true ? null : home)
        : use === 'print' && mailing && member.confidential_address === true ? mailing : member.confidential_address === true ? null : home;
    const addressWhy = address ? undefined : hold ? SAFETY_HOLD_WHY : member.confidential_address === true ? CONFIDENTIAL_ADDRESS_WHY : member.no_fixed_address === true ? 'No fixed address.' : undefined;
    const hidePhone = hold || member.confidential_phone === true;
    return {
        address, addressWhy,
        phone: hidePhone ? null : phone, phoneAlt: hidePhone ? null : phoneAlt,
        phoneWhy: hidePhone ? (hold ? SAFETY_HOLD_WHY : CONFIDENTIAL_PHONE_WHY) : undefined,
    };
}
export const addressLines = (a) => [[a.street, a.unit].filter(Boolean).join(' '), [a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean);
