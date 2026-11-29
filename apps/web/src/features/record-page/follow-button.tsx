'use client';

import { useTranslations } from 'next-intl';
import { NotificationsIcon, cn } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useFollow } from './contact360-api';
import { rpBtn } from './rp-ui';

/**
 * Follow / Unfollow for any record: followers are notified of its activity. Shows nothing while the state is unknown or when the
 * viewer cannot read the record. Below `md` it is an icon, like the other header controls.
 */
export function FollowButton({ object, id }: { object: string; id: string }) {
  const t = useTranslations('contact360.follow');
  const { status, toggle } = useFollow(object, id);
  if (!status.data) return null;
  const following = status.data.following;
  const label = following ? t('unfollow') : t('follow');
  const press = () => toggle.mutate(!following, {
    onSuccess: (s) => notify.success(s.following ? t('nowFollowing') : t('stopped')),
    onError: (e) => notify.error(e, t('failed')),
  });
  return (
    <button
      type="button" onClick={press} disabled={toggle.isPending} aria-pressed={following} aria-label={t(following ? 'unfollowAria' : 'followAria')} title={t('followers', { count: status.data.followers })}
      className={cn(rpBtn, 'max-md:size-9 max-md:!px-0', following && 'bg-jade-tint text-jade-text')}
    >
      <NotificationsIcon size={16} strokeWidth={2} aria-hidden />
      <span className="max-md:hidden">{label}</span>
    </button>
  );
}
