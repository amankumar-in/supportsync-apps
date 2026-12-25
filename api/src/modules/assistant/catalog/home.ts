// Assistant catalog: home screen routes (/api/home).
import { route, skip } from '../catalog.js';

route('GET /api/home/my-work', 'get_my_work', 'Get my work list', 'read', 'Returns what the current user should do now.');
route('GET /api/home/agency-totals', 'get_agency_totals', 'Get the agency totals', 'read', 'Returns the agency’s totals for the executive director and the administrator: members, referrals, late tasks and unpaid claims, without names.');
route('GET /api/home/supervisor', 'get_supervisor_dashboard', 'Get the supervisor dashboard', 'read', 'Returns team or agency counts for supervisors.', { fields: { scope: 'team or all', program: 'only the cases of this program (its id)' } });
