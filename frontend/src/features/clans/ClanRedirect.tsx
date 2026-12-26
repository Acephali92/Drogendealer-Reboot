import { Navigate } from 'react-router-dom';
import { useMe } from '@/api/queries';
import { Skeleton } from '@/components/ui/Feedback';

/** `/clan` (Link aus Meldungen wie CLAN_BALLOT): zum eigenen Clan, ohne Clan zur Übersicht. */
export function ClanRedirect() {
  const me = useMe();
  if (me.isPending) return <Skeleton className="h-96" />;
  const id = me.data?.clanId;
  return <Navigate to={id ? `/clans/${encodeURIComponent(id)}` : '/clans'} replace />;
}
