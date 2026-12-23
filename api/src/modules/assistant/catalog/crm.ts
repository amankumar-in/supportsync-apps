// Assistant catalog: lead conversion and lead capture forms (/api/crm).
import { route, skip } from '../catalog.js';

route('POST /api/crm/leads/:id/convert', 'convert_lead', 'Convert a lead', 'final', 'Turns a lead into a member with a referral, or into a partner organization and contact. A lead converts once. id: the lead.', { fields: { mode: 'member or partner', programId: 'program for the referral, required for member', existingMemberId: 'use this member instead of creating one', payerId: 'health plan id', existingOrganizationId: 'use this organization', createOpportunity: 'also create an opportunity' } });
route('PATCH /api/crm/lead-forms/:id', 'update_lead_form', 'Change a public lead form', 'final', 'Changes a public lead capture form or turns it on or off. id: the form.', { fields: { config: 'what the public form shows', active: 'whether the public can use it' } });

skip('file upload', 'POST /api/crm/business-card');
skip('tries a form out on the screen where it is made', 'POST /api/crm/lead-forms/test');
skip('shows the public form link token', 'GET /api/crm/lead-forms', 'POST /api/crm/lead-forms');
