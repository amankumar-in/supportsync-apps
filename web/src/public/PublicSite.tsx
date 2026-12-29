import { Navigate, Route, Routes } from 'react-router';
import { BookingPublicPage } from '../modules/calendar/public/BookingPublicPage';

/** SupportSync's own demo page: the booking page "demo" of SupportSync's own sales, at a short address. */
export function PublicSite() {
  return (
    <Routes>
      <Route index element={<BookingPublicPage page={{ agency: 'supportsync', slug: 'demo' }} />} />
      <Route path="*" element={<Navigate to="/demo" replace />} />
    </Routes>
  );
}
