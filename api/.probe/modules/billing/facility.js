/** Bills for a stay: they need an admission date and hour, a discharge status and an admitting diagnosis. */
const STAY = ['011', '018', '021', '028', '041', '065', '066', '086'];
/** Other bills that carry an admission or start of care date. */
const START_OF_CARE = ['012', '022', '032', '033', '034', '081', '082'];
export const isStay = (billType) => STAY.includes(String(billType ?? ''));
export const needsAdmissionDate = (billType) => isStay(billType) || START_OF_CARE.includes(String(billType ?? ''));
/** Room and board is counted in days; everything else in units. */
export const isAccommodation = (revenueCode) => /^0(1\d|2[01])\d$/.test(String(revenueCode ?? ''));
/** The four digits of form locator 4. A replacement or void sets the last one. */
export const typeOfBill = (doc) => (doc.facility?.billType ? `${doc.facility.billType}${doc.frequency !== '1' ? doc.frequency : doc.facility.billFrequency}` : '');
export const isFacility = (doc) => Boolean(doc.facility);
/** Turns what a person typed for the type of bill (131, 0131) into its four stored digits. */
export function billTypeDigits(value) {
    const v = String(value ?? '').trim().toUpperCase();
    if (/^0\d{2}[0-9A-Z]$/.test(v))
        return v;
    return /^\d{2}[0-9A-Z]$/.test(v) ? `0${v}` : null;
}
export const DEFAULT_KEYS = ['bill_type', 'admission_type', 'point_of_origin', 'discharge_status', 'condition_codes', 'values', 'attending', 'report_rendering', 'revenue_code'];
const filled = (v) => !(v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length));
/** The first level that has a value wins, field by field. A claim's own empty list or null counts as "none", so a default can be removed on one claim. */
export function resolveFacility(claim, ...defaults) {
    const out = {};
    for (const level of [...defaults].reverse())
        for (const [k, v] of Object.entries(level ?? {}))
            if (filled(v))
                out[k] = v;
    for (const [k, v] of Object.entries(claim ?? {}))
        if (v !== undefined)
            out[k] = v;
    return out;
}
