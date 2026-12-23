// Assistant catalog: prescribing (/api/rx). Reading and preparing are named actions; these two stay with the person.
import { skip } from '../catalog.js';

skip('the prescriber approves and signs on the screen', 'POST /api/rx/prescriptions/:id/approve');
skip('file download', 'GET /api/rx/prescriptions/:id/pdf');
