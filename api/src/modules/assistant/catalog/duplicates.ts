// Assistant catalog: Duplicate check (/api/duplicates).
import { route, skip } from '../catalog.js';

route('POST /api/duplicates/check', 'search_possible_duplicates', 'Check for possible duplicate records', 'read', 'Finds existing records that may be the same as the values about to be saved.', { fields: { object: 'record type key', values: 'field values to compare', excludeId: 'record id to leave out' } });
