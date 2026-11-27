import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { navKey, useNavigationTree } from './use-navigation';

/** Favourites are the member's personal RECORD nav items. */
export function useFavourites() {
  const tree = useNavigationTree();
  const qc = useQueryClient();
  const ids = new Set((tree.data?.personal ?? []).filter((n) => n.type === 'RECORD').map((n) => String(n.target.recordId)));
  const toggle = useMutation({
    mutationFn: (v: { object: string; recordId: string; label: string }) => api.post('/navigation/favourites/toggle', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: navKey() }),
  });
  return { isFavourite: (recordId: string) => ids.has(recordId), toggle: toggle.mutate };
}
