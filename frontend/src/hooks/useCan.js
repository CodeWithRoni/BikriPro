import { useSelector } from 'react-redux';
import { can } from '../components/layout/nav';

/** const can = useCan(); can('cost') — what the signed-in person may see and do (admins: everything). */
export default function useCan() {
  const user = useSelector((s) => s.auth.user);
  return (perm) => can(user, perm);
}
