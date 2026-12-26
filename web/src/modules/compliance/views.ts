// Compliance is one page: the items and registers, the disclosure log and the compliance program are its views (they were three pages until 2026-12-26).
import type { ViewDef } from '../../platform/Views';

/** Who works on the items: the rights the Compliance entry of the menu asked for before the views were joined. Somebody with the right of another view only lands on that view. */
const ITEMS = ['compliance.manage', 'grievance.view', 'incident_report.view', 'privacy_incident.view', 'records_request.view', 'safety.lift_hold', 'phi.break_glass', 'privacy.grant_sensitive'];
export type ComplianceView = 'items' | 'disclosures' | 'program';
export const COMPLIANCE_VIEWS: Array<ViewDef<ComplianceView>> = [
  { key: 'items', label: 'Items', may: ITEMS }, { key: 'disclosures', label: 'Disclosure log', may: 'disclosure.view' },
  { key: 'program', label: 'Program', may: ['compliance.manage', 'compliance.legal_hold', 'privacy.access_review', 'privacy.grant_sensitive'] },
];
