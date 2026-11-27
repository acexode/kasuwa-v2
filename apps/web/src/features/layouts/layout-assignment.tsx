'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Field, Input, MultiSelect, Select } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { setAssignment } from './editor-state';
import type { Layout } from './types';
import { useRecordTypes } from './use-layouts';

const ANY = '__any__';

type Named = { id: string; label?: string; name?: string };

function useNamed(path: string) {
  return useQuery({
    queryKey: qk(getTenant(), 'layouts', 'assignment', path),
    queryFn: async () => (await api.get<{ data: Named[] }>(path)).data,
    staleTime: 60_000,
  });
}

/** A short human summary of who a layout applies to (also used as the editor's one-line hint). */
export function describeAssignment(l: Pick<Layout, 'roleIds' | 'programmeIds' | 'recordTypeId'>): 'everyone' | 'targeted' {
  return l.roleIds.length || l.programmeIds.length || l.recordTypeId ? 'targeted' : 'everyone';
}

/**
 * "Who sees this layout" controls of the layout editor: per-role, per-programme and per-record-type assignment.
 * Empty roles/programmes mean everyone, no record type means every type; the most specific match wins on the server.
 */
export function LayoutAssignment({ layout }: { layout: Layout }) {
  const t = useTranslations('recordPage.layout.assign');
  const roles = useNamed('/roles');
  const programmes = useNamed('/programmes');
  const types = useRecordTypes(layout.objectId ?? undefined);

  return (
    <fieldset className="grid gap-3 rounded border border-border p-3 sm:grid-cols-2" aria-label={t('title')}>
      <legend className="px-1 text-sm font-medium">{t('title')}</legend>
      <Field label={t('name')} className="sm:col-span-2">
        {(id) => <Input id={id} value={layout.name} onChange={(e) => setAssignment({ name: e.target.value })} />}
      </Field>
      <Field label={t('roles')} hint={layout.roleIds.length ? undefined : t('everyone')}>
        {(id) => (
          <MultiSelect
            id={id}
            value={layout.roleIds}
            onValueChange={(v) => setAssignment({ roleIds: v })}
            options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.label ?? r.name ?? r.id }))}
            placeholder={t('rolesPlaceholder')}
          />
        )}
      </Field>
      <Field label={t('programmes')} hint={layout.programmeIds.length ? undefined : t('allProgrammes')}>
        {(id) => (
          <MultiSelect
            id={id}
            value={layout.programmeIds}
            onValueChange={(v) => setAssignment({ programmeIds: v })}
            options={(programmes.data ?? []).map((p) => ({ value: p.id, label: p.name ?? p.label ?? p.id }))}
            placeholder={t('programmesPlaceholder')}
          />
        )}
      </Field>
      {(types.data?.length ?? 0) > 0 && (
        <Field label={t('recordType')} className="sm:col-span-2">
          {(id) => (
            <Select
              id={id}
              value={layout.recordTypeId ?? ANY}
              onValueChange={(v) => setAssignment({ recordTypeId: v === ANY ? null : v })}
              options={[{ value: ANY, label: t('allTypes') }, ...(types.data ?? []).map((x) => ({ value: x.id, label: x.label }))]}
            />
          )}
        </Field>
      )}
    </fieldset>
  );
}
