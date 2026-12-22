// Assistant catalog: Where a case's assessment comes from (/api/assessment-source).
import { route, skip } from '../catalog.js';

route('GET /api/assessment-source', 'get_assessment_source', 'Get where assessment comes from', 'read', 'Tells whether the assessment for a member, referral or episode is the health plan\'s form or the built-in one, and whether it is done.', { fields: { memberId: 'member id', referralId: 'referral id', episodeId: 'episode id' } });
