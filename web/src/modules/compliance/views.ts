// Compliance is one page: the items and registers, the disclosure log and the compliance program are its views (they were three pages until 2026-12-26).
import type { ViewDef } from '../../platform/Views';

export type ComplianceView = 'items' | 'disclosures' | 'program';
export const COMPLIANCE_VIEWS: Array<ViewDef<ComplianceView>> = [
  { key: 'items', label: 'Items' }, { key: 'disclosures', label: 'Disclosure log', may: 'disclosure.view' },
  { key: 'program', label: 'Program', may: ['compliance.manage', 'compliance.legal_hold', 'privacy.access_review', 'privacy.grant_sensitive'] },
];
