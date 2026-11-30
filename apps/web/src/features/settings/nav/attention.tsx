'use client';

import { useEffect } from 'react';
import { useMyProfile } from '../profile/use-profile';
import { useData } from '../security/use-s1';
import { setSettingsAttention } from './registry';

/** Headless: raises the sidebar dots for the You pages (unverified email, two-factor off). */
export function YouAttention() {
  const profile = useMyProfile();
  const tfa = useData<{ totpEnabled: boolean }>('/me/security/2fa');
  const unverified = !!profile.data && !profile.data.emailVerifiedAt;
  const noTfa = !!tfa.data && !tfa.data.totpEnabled;
  useEffect(() => setSettingsAttention('profile', unverified), [unverified]);
  useEffect(() => setSettingsAttention('profile-security', noTfa), [noTfa]);
  return null;
}
