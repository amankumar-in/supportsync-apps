// Checks what a person enters for a facility claim: each code's shape, and that a code always comes with its date, period or amount.
import { z } from 'zod';
import { billTypeDigits, type FacilityInput } from './facility.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');
const hour = z.string().regex(/^([01]\d|2[0-3])$/, 'Enter an hour from 00 to 23.');
const two = z.string().trim().toUpperCase().regex(/^[0-9A-Z]{2}$/, 'Enter a 2-character code.');
const one = z.string().trim().toUpperCase().regex(/^[0-9A-Z]$/, 'Enter a 1-character code.');
const icd = z.string().trim().toUpperCase().regex(/^[A-TV-Z]\d[0-9A-Z](\.?[0-9A-Z]{1,4})?$/, 'Enter a valid ICD-10 code.');
const procedure = z.object({ code: z.string().trim().toUpperCase().regex(/^[0-9A-Z]{7}$/, 'Enter a 7-character ICD-10 procedure code.'), date: day });
const provider = z.object({ user_id: z.string().max(100).nullish(), first_name: z.string().trim().max(35).nullish(), last_name: z.string().trim().max(60).nullish(), npi: z.string().regex(/^\d{10}$/, 'An NPI has 10 digits.').nullish(), taxonomy: z.string().trim().max(10).nullish() })
  .refine((p) => p.user_id || (p.last_name && p.npi), 'Choose a staff member, or enter a last name and NPI.');
export const revenueCode = z.string().regex(/^\d{4}$/, 'A revenue code has 4 digits.');

export const facilityInput = z.object({
  bill_type: z.string().transform((v, c) => { const d = billTypeDigits(v); if (!d) c.addIssue({ code: 'custom', message: 'A type of bill has 4 digits, starting with 0.' }); return d ?? ''; }).nullable(),
  statement_from: day.nullable(), statement_to: day.nullable(), admission_date: day.nullable(), admission_hour: hour.nullable(), admission_type: z.string().regex(/^\d$/, 'Admission type is 1 digit.').nullable(), point_of_origin: one.nullable(),
  discharge_hour: hour.nullable(), discharge_status: z.string().regex(/^\d{2}$/, 'Patient discharge status has 2 digits.').nullable(), medical_record_number: z.string().trim().max(24).nullable(), condition_codes: z.array(two).max(24),
  occurrences: z.array(z.object({ code: two, date: day })).max(24), occurrence_spans: z.array(z.object({ code: two, from: day, to: day }).refine((s) => s.to >= s.from, 'The period ends before it starts.')).max(24), values: z.array(z.object({ code: two, amount: z.number().min(0).max(9_999_999) })).max(24),
  accident_state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Enter a 2-letter state.').nullable(), admitting_diagnosis: icd.nullable(), visit_reasons: z.array(icd).max(3), external_causes: z.array(icd).max(12),
  present_on_admission: z.record(z.string().max(8), z.enum(['Y', 'N', 'U', 'W', '1'])), drg: z.string().regex(/^\d{3,4}$/, 'A DRG has 3 or 4 digits.').nullable(), principal_procedure: procedure.nullable(), other_procedures: z.array(procedure).max(24),
  attending: provider.nullable(), operating: provider.nullable(), other_operating: provider.nullable(), referring: provider.nullable(), report_rendering: z.boolean().nullable(), revenue_code: revenueCode.nullable(),
}).partial().strict() satisfies z.ZodType<FacilityInput, unknown>;
