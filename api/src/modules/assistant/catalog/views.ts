// Assistant catalog: saved list views (/api/views).
import { route } from '../catalog.js';
route('PATCH /api/views/:id', 'change_saved_view', 'Change a saved view', 'change', 'Renames a saved view of a list, or changes its filters, columns, order or who sees it. id: the view.');
route('DELETE /api/views/:id', 'delete_saved_view', 'Delete a saved view', 'final', 'Deletes a saved view of a list. The records stay. id: the view.');
