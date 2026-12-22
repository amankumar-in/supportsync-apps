// Assistant catalog: Merged duplicate records (/api/merges).
import { route, skip } from '../catalog.js';

route('POST /api/merges/:id/undo', 'undo_record_merge', 'Undo a record merge', 'change', 'Restores both records and their links after a merge. id: the merge.');
