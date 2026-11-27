'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, Field, Input } from '@kasuwa/ui';

export type ViewSharing = { roles: string[]; teams: string[]; programmes: string[] };

/**
 * LOCAL STUB of W3-B1's `ViewSharingDialog` (`features/settings/sharing-picker`), same name and props.
 * When B1 is merged, replace the import in `view-switcher.tsx` with
 * `import { ViewSharingDialog } from '@/features/settings/sharing-picker'` and delete this file.
 * `onChange` receives the new sharing value; the caller persists it.
 */
export function ViewSharingDialog({ value, onChange, onClose }: { objectId: string; viewId: string; value: ViewSharing; onChange: (v: ViewSharing) => void; onClose: () => void }) {
  const t = useTranslations('views.sharing');
  const [draft, setDraft] = useState({ roles: value.roles.join(', '), teams: value.teams.join(', '), programmes: value.programmes.join(', ') });
  const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('title')}
      description={t('description')}
      footer={<><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button variant="primary" onClick={() => { onChange({ roles: list(draft.roles), teams: list(draft.teams), programmes: list(draft.programmes) }); onClose(); }}>{t('save')}</Button></>}
    >
      <div className="flex flex-col gap-3">
        <Field label={t('roles')}>{(id) => <Input id={id} value={draft.roles} onChange={(e) => setDraft({ ...draft, roles: e.target.value })} />}</Field>
        <Field label={t('teams')}>{(id) => <Input id={id} value={draft.teams} onChange={(e) => setDraft({ ...draft, teams: e.target.value })} />}</Field>
        <Field label={t('programmes')}>{(id) => <Input id={id} value={draft.programmes} onChange={(e) => setDraft({ ...draft, programmes: e.target.value })} />}</Field>
      </div>
    </Dialog>
  );
}
