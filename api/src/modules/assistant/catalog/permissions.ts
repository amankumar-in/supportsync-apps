// Assistant catalog: the permission list (/api/permissions).
import { route, skip } from '../catalog.js';

route('GET /api/permissions/catalog', 'list_permissions', 'List permissions roles can have', 'read', 'Lists every permission a role can be given, with its meaning.');
