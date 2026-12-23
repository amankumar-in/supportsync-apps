// A link to one check, from a list, a search or another record, opens it over the list of checks.
import { Navigate, useParams } from 'react-router';
export default function CheckLink() { const { id } = useParams(); return <Navigate to={`/eligibility?tab=history&check=${id}`} replace />; }
