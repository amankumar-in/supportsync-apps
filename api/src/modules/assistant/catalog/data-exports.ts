// Assistant catalog: Data export files (/api/data-exports).
import { card } from '../catalog.js';
card('POST /api/data-exports/:id/files/:name', 'download_data_export', 'Download a file of a data export', 'One file of a finished export of the agency’s records. id: the export; name: the file, as list_data_exports gives it.', { does: 'file', button: 'Download', asks: [{ key: 'password', label: 'Password to open the file, 12 characters or more', kind: 'secret' }] });
