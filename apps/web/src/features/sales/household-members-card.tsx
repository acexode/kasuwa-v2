'use client';

import { useTranslations } from 'next-intl';
import { Initials } from '@/features/relay/relay-ui';
import { Skeleton } from '@kasuwa/ui';
import { Pill } from '@/features/relay/relay-ui';
import { useHouseholdMembers, type HouseholdMember } from './use-household-members';

const nameOf = (n: HouseholdMember['name']) => (typeof n === 'string' ? n : [n.firstName, n.lastName].filter(Boolean).join(' '));
const pick = (v: unknown, key: string): string => ((v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : null) as string | null) ?? '';

/** The people who live together under one household record, the main contact first. */
export function HouseholdMembersCard({ householdId }: { householdId: string }) {
  const t = useTranslations('w24cSales.household');
  const q = useHouseholdMembers(householdId);
  return (
    <section aria-label={t('title')} className="flex flex-col gap-2" data-testid="household-members">
      <h3 className="m-0 text-[14px] font-semibold">{t('title')}</h3>
      {q.isPending ? <Skeleton className="h-16" /> : q.isError ? <p role="alert" className="m-0 text-[13px] text-status-critical-text">{t('error')}</p> : q.data.members.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('empty')}</p> : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {q.data.members.map((m) => {
            const name = nameOf(m.name) || t('unnamed');
            const detail = [pick(m.emails, 'primaryEmail'), pick(m.phones, 'primaryPhoneNumber')].filter(Boolean).join(' · ');
            return (
              <li key={m.id} className="flex items-center gap-2.5">
                <Initials name={name} />
                <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[13px] font-semibold">{name}</span><span className="truncate text-[12px] text-slate">{detail || t('noDetails')}</span></span>
                {q.data.household.primaryContactId === m.id && <Pill tone="jade">{t('primary')}</Pill>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
