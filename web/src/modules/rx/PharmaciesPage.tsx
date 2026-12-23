// The pharmacies the agency sends to, searched by name, ZIP code or phone and filtered by 24 hours, mail order and specialty.
// A network's pharmacy directory is not connected, so the list is the agency's own.
import { ObjectListPage } from '../../platform/ObjectListPage';

export function PharmaciesPage() {
  return <ObjectListPage object="rx_pharmacy" />;
}
