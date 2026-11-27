import { useNavSync } from './use-navigation';
import { useCommandSync } from './use-command-sync';
import { usePresenceHeartbeat } from '@/features/notifications/use-notifications';

/**
 * The single hook the shell calls (one line in `app-shell.tsx`): data-driven navigation, tenant commands and the
 * tab-presence heartbeat that suppresses web push while the app is open.
 */
export function useS4Shell(enabled: boolean) {
  useNavSync(enabled);
  useCommandSync(enabled);
  usePresenceHeartbeat(enabled);
}
