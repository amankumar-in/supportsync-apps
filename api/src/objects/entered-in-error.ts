// Records that are kept once signed, sent or approved, and may still have been made by mistake, for example on the wrong member.
// Precedent: Epic's "mark as erroneous": the record leaves the chart and every count, and stays on file with who, when and why.
import { getObject } from '../platform/registry.js';
import { area, datetime, text } from './helpers.js';

export const ERROR_TYPES = ['consent', 'referral_out', 'care_plan', 'form_response', 'abn_notice', 'partner_agreement'] as const;
for (const key of ERROR_TYPES) {
  getObject(key)!.fields.push(datetime('error_at', 'Entered in error on', { readOnly: true }), text('error_by_name', 'Marked in error by', { readOnly: true }), area('error_reason', 'Why it was an error', { readOnly: true }));
}
