// Assistant catalog: photos of insurance cards and IDs (/api/cards).
import { route, skip } from '../catalog.js';

route('GET /api/cards/members/:memberId', 'list_member_card_photos', 'List a member\'s card photos', 'read', 'Lists the insurance card photos on file for a member\'s coverage. memberId: the member.');

skip('file upload', 'POST /api/cards/scans');
skip('file download', 'GET /api/cards/scans/:id/:side', 'GET /api/cards/coverage/:id/:side');
