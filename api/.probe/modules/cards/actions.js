// The card scanning tasks as named server actions, for the screens and for the AI.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { discardScan, openScans, readScan, saveIdCard, saveInsuranceCard, viewScan } from './scans.js';
const scanId = z.uuid('Card scan is required.').describe('The card scan, from uploading the photos or from list_card_scans.');
const memberFor = z.uuid('Select a member.').optional().describe('The member the card belongs to. Needed only when the photos were taken before a member was chosen.');
const day = (what) => z.iso.date('Enter a valid date.').describe(what);
const short = (what, max = 120) => z.string().trim().max(max).describe(what);
defineAction({
    name: 'read_card', title: 'Read card', effect: 'draft', permission: ['member.view'],
    description: 'Reads the values printed on a photographed insurance card or ID and returns them beside what is on file. Saves nothing to the member.',
    input: z.object({ scan_id: scanId }), run: (ctx, i) => readScan(ctx, i.scan_id),
});
defineAction({
    name: 'get_card_scan', title: 'Open card scan', effect: 'read', permission: ['member.view'],
    description: 'Returns one card scan: the values read, how sure the reader was, what is on file, and any warning.',
    input: z.object({ scan_id: scanId }), run: (ctx, i) => viewScan(ctx, i.scan_id),
});
defineAction({
    name: 'list_card_scans', title: 'List card scans', effect: 'read', permission: ['member.view'],
    description: 'Lists a member’s card photos that nobody has reviewed yet, including photos sent in the member website.',
    input: z.object({ member_id: z.uuid('Select a member.').describe('The member.') }), run: async (ctx, i) => ({ scans: await openScans(ctx, i.member_id) }),
});
defineAction({
    name: 'save_insurance_card', title: 'Save insurance card', effect: 'change', permission: ['member.view', 'coverage.view'],
    description: 'Saves accepted values from an insurance card to a coverage (existing or new) and files the photos on it. Send only values a person has checked against the card.',
    input: z.object({
        scan_id: scanId, member_id: memberFor,
        coverage_id: z.uuid('Select a coverage.').nullable().optional().describe('The coverage to update. Leave empty to add a new coverage.'),
        values: z.object({
            payer_id: z.uuid('Select a payer.').optional().describe('The payer record. Required for a new coverage.'), plan_name: short('Plan name as printed on the card.').optional(), member_number_text: short('Member ID on the card.', 40).optional(),
            group_number: short('Group number.', 40).optional(), subscriber_name: short('Subscriber: first name, then last name, as on the card.').optional(), effective_date: day('Date the coverage starts, YYYY-MM-DD.').optional(),
            rx_bin: z.string().regex(/^\d{6}$/, 'Rx BIN has six digits.').optional().describe('Pharmacy BIN: six digits.'), rx_pcn: short('Pharmacy processor control number (PCN).', 20).optional(), rx_group: short('Pharmacy group.', 20).optional(),
        }).describe('Only the values the person accepted. A value left out stays as it is on file.'),
        member_values: z.object({ cin: short('Medi-Cal ID (CIN): eight digits and a letter.', 9).optional(), mbi: short('Medicare number (MBI): eleven characters.', 13).optional() }).optional().describe('IDs to save on the member record as well.'),
    }), run: (ctx, i) => saveInsuranceCard(ctx, i),
});
defineAction({
    name: 'save_id_card', title: 'Save ID card', effect: 'change', permission: ['member.view'],
    description: 'Saves accepted values from a driver license or state ID to the member and files the photos. Send only values a person has checked against the card.',
    input: z.object({
        scan_id: scanId, member_id: memberFor,
        values: z.object({
            first_name: short('Legal first name.').optional(), middle_name: short('Middle name.').optional(), last_name: short('Legal last name.').optional(), date_of_birth: day('Date of birth, YYYY-MM-DD.').optional(),
            street: short('Street address.', 200).optional(), city: short('City.').optional(), state: short('Two-letter state.', 2).optional(), zip: short('ZIP code.', 10).optional(),
        }).describe('Only the values the person accepted.'),
        expires_on: z.iso.date('Enter a valid date.').nullable().optional().describe('Date the ID expires, YYYY-MM-DD.'),
    }), run: (ctx, i) => saveIdCard(ctx, i),
});
defineAction({
    name: 'discard_card_scan', title: 'Discard card scan', effect: 'final', permission: ['member.view'],
    description: 'Discards card photos without saving any value. The photos cannot be reviewed again.',
    input: z.object({ scan_id: scanId }), run: (ctx, i) => discardScan(ctx, i.scan_id),
});
