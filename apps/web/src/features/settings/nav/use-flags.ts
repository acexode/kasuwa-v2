'use client';

import { useMyProfile } from '../profile/use-profile';

/** Permission flags of the signed-in member, or null while unknown (the nav then shows everything). */
export function useSettingsFlags(): ReadonlySet<string> | null {
  const q = useMyProfile();
  return q.data ? new Set(q.data.permissionFlags) : null;
}
