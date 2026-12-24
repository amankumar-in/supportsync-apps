// Assistant catalog: photos of insurance cards and IDs (/api/cards).
import { FILE, card, route, takes } from '../catalog.js';

route('GET /api/cards/members/:memberId', 'list_member_card_photos', 'List a member\'s card photos', 'read', 'Lists the insurance card photos on file for a member\'s coverage. memberId: the member.');
card('POST /api/cards/scans', 'read_card_photo', 'Read an insurance card or ID', 'Takes a photo of an insurance card or an ID and reads it. Then show the result with the action that reads a card scan. kind: insurance or id; member_id and coverage_id when known.', { does: 'upload', button: 'Read card', asks: [FILE('Front', 'image/jpeg,image/png', 'front'), { ...FILE('Back', 'image/jpeg,image/png', 'back'), optional: true }], tell: ['scan_id'] }, { input: takes({ kind: 'insurance or id', member_id: 'The member.', coverage_id: 'The coverage the card belongs to.' }, ['kind']) });
card('GET /api/cards/scans/:id/:side', 'download_card_scan', 'Download a card scan', 'The photo of a scanned card. side: front or back.', { does: 'file', button: 'Download' });
card('GET /api/cards/coverage/:id/:side', 'download_insurance_card', 'Download an insurance card', 'The photo of the insurance card on a coverage. id: the coverage; side: front or back.', { does: 'file', button: 'Download' });
