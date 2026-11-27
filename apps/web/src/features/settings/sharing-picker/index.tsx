'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Button, Checkbox, Dialog, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { notify } from '@/shell/notify';
import { useData } from '../security/use-s1';

export type ViewAudience = { roles: string[]; teams: string[]; programmes: string[] };
export type ViewSharingDialogProps = {
  objectId: string;
  viewId: string;
  /** The view's current `sharedWith`. Empty lists everywhere means "everyone in the workspace". */
  value: ViewAudience;
  /** Called with the saved audience after the API accepted it. */
  onChange: (next: ViewAudience) => void;
  onClose: () => void;
};

type Option = { id: string; label: string };
type Group = keyof ViewAudience;

const toggle = (list: string[], id: string, on: boolean) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));

function Section({ title, options, loading, selected, onToggle }: { title: string; options: Option[]; loading: boolean; selected: string[]; onToggle: (id: string, on: boolean) => void }) {
  const t = useTranslations('access.sharing');
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-sm font-medium">{title}</legend>
      {loading && <Skeleton className="h-5 w-40" />}
      {!loading && options.length === 0 && <p className="text-sm text-fg-muted">{t('none')}</p>}
      {options.map((o) => <Checkbox key={o.id} label={o.label} checked={selected.includes(o.id)} onCheckedChange={(v) => onToggle(o.id, v === true)} />)}
    </fieldset>
  );
}

/**
 * Choose which roles, teams and programmes can see a shared view. Saving makes the view SHARED and stores the audience
 * with `PATCH /views/:id`. `objectId` scopes the cache refresh.
 */
export function ViewSharingDialog({ objectId, viewId, value, onChange, onClose }: ViewSharingDialogProps) {
  const t = useTranslations('access.sharing');
  const qc = useQueryClient();
  const roles = useData<{ id: string; label: string }[]>('/roles');
  const teams = useData<{ id: string; name: string }[]>('/teams');
  const programmes = useData<{ id: string; name: string }[]>('/programmes');
  const [draft, setDraft] = useState<ViewAudience>({ roles: value.roles ?? [], teams: value.teams ?? [], programmes: value.programmes ?? [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const everyone = draft.roles.length + draft.teams.length + draft.programmes.length === 0;
  const pick = (g: Group) => (id: string, on: boolean) => setDraft((d) => ({ ...d, [g]: toggle(d[g], id, on) }));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/views/${viewId}`, { visibility: 'SHARED', sharedWith: draft });
      await qc.invalidateQueries({ queryKey: [getTenant() ?? '_', 'views', objectId] });
      onChange(draft);
      notify.success(t('saved'));
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={t('title')} description={t('description')}
      footer={<><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button variant="primary" loading={busy} onClick={() => void save()}>{t('save')}</Button></>}>
      <div className="flex flex-col gap-4">
        {error && <Banner tone="danger">{error}</Banner>}
        <Banner tone="info">{everyone ? t('everyone') : t('restricted')}</Banner>
        <Section title={t('roles')} loading={roles.isLoading} options={(roles.data ?? []).map((r) => ({ id: r.id, label: r.label }))} selected={draft.roles} onToggle={pick('roles')} />
        <Section title={t('teams')} loading={teams.isLoading} options={(teams.data ?? []).map((x) => ({ id: x.id, label: x.name }))} selected={draft.teams} onToggle={pick('teams')} />
        <Section title={t('programmes')} loading={programmes.isLoading} options={(programmes.data ?? []).map((x) => ({ id: x.id, label: x.name }))} selected={draft.programmes} onToggle={pick('programmes')} />
      </div>
    </Dialog>
  );
}
