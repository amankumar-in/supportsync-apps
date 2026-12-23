// Accident, illness, hospital and program details on a claim (CMS-1500 boxes 10, 14 to 16, 18, 19 and 24H; 837P loop 2300).
import { z } from 'zod';
import { badRequest } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { EXTRA_FIELDS } from './claims.js';
import { get, today, update } from './store.js';
const day = (what) => z.iso.date().nullable().optional().describe(what);
defineAction({
    name: 'save_claim_information', title: 'Save additional claim information', effect: 'draft', permission: ['claim.edit'], description: 'Sets the accident, illness, hospital, referral and program details of a professional claim that has not been approved. A field left out keeps its value; null clears it.',
    input: z.object({
        claim_id: z.uuid('Claim is required.').describe('The claim.'), accident_type: z.enum(['auto', 'employment', 'other']).nullable().optional().describe('What the condition is related to.'), accident_date: day('Accident date. Required with an accident.'), accident_state: z.string().regex(/^[A-Z]{2}$/, 'Enter the two-letter state.').nullable().optional().describe('State of an auto accident, two letters. Required for auto.'),
        onset_date: day('When the current illness or injury began.'), initial_treatment_date: day('First treatment for it.'), unable_from: day('First day unable to work.'), unable_to: day('Last day unable to work.'), admitted_on: day('Hospital admission related to the services.'), discharged_on: day('Hospital discharge.'),
        referral_number: z.string().trim().max(50).nullable().optional().describe('The payer’s referral number.'), epsdt: z.boolean().optional().describe('The services come from an early screening (EPSDT) visit.'), epsdt_referral: z.enum(['AV', 'S2', 'ST', 'NU']).nullable().optional().describe('AV: referral offered, not used. S2: under treatment. ST: new services requested. NU: not referred.'),
        special_program: z.enum(['02', '03', '05', '09']).nullable().optional().describe('Special program code.'), claim_note: z.string().trim().max(80, 'Use 80 characters or fewer.').nullable().optional().describe('A note to the payer, box 19.'),
    }),
    run: async (ctx, { claim_id: id, ...i }) => {
        const claim = await get(ctx, 'claim', id);
        if (claim.status !== 'draft')
            throw badRequest('This claim has been approved or sent. Start a replacement to correct it.');
        if (claim.form === '837i')
            throw badRequest('An institutional claim carries these under Institutional details.');
        const v = { ...Object.fromEntries(EXTRA_FIELDS.map((k) => [k, claim[k] instanceof Date ? claim[k].toISOString().slice(0, 10) : claim[k] ?? null])), ...i };
        if (v.accident_type && !v.accident_date)
            throw fieldError('accident_date', 'Accident date is required.');
        if (v.accident_type === 'auto' && !v.accident_state)
            throw fieldError('accident_state', 'Accident state is required.');
        if (!v.accident_type) {
            v.accident_date = null;
            v.accident_state = null;
        }
        if (!v.epsdt)
            v.epsdt_referral = null;
        for (const k of ['accident_date', 'onset_date', 'initial_treatment_date', 'admitted_on'])
            if (v[k] && String(v[k]).slice(0, 10) > today(ctx))
                throw fieldError(k, 'The date cannot be in the future.');
        for (const [a, b, label] of [['unable_from', 'unable_to', 'The last day'], ['admitted_on', 'discharged_on', 'Discharge']])
            if (v[a] && v[b] && String(v[b]).slice(0, 10) < String(v[a]).slice(0, 10))
                throw fieldError(b, `${label} must be on or after the first.`);
        if (v.discharged_on && !v.admitted_on)
            throw fieldError('admitted_on', 'Hospital admission is required.');
        return { claim: await update(ctx, 'claim', id, v, 'Additional claim information') };
    },
});
