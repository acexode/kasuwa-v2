'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Button, Dialog } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { LabelledSelect } from '../you-ui';
import { useChangeKeyRole } from './use-security-admin';
import type { Role } from './use-s1';

/** Move an API key to another role without issuing a new secret. The key's reach changes at once. */
export function ChangeKeyRoleDialog({ target, roles, isAdmin, onClose }: { isAdmin: (r: Role) => boolean; target: { id: string; name: string; roleId: string } | null; roles: Role[]; onClose: () => void }) {
  const t = useTranslations('w24a.keyRole');
  const change = useChangeKeyRole();
  const [roleId, setRoleId] = useState('');
  useEffect(() => { if (target) setRoleId(target.roleId); }, [target]);
  const next = roles.find((r) => r.id === roleId);
  const current = roles.find((r) => r.id === target?.roleId);
  const same = roleId === target?.roleId;
  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onClose(); }} title={t('title', { name: target?.name ?? '' })} description={t('help')} closeLabel={t('close')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!roleId || same} loading={change.isPending} onClick={() => target && change.mutate({ id: target.id, roleId }, { onSuccess: () => { notify.success(t('changed', { name: target.name, role: next?.label ?? '' })); onClose(); } })}>{t('save')}</Button>
        </>
      }>
      <div className="flex flex-col gap-4">
        <LabelledSelect label={t('role')} value={roleId} options={roles.map((r) => ({ value: r.id, label: r.label }))} onValueChange={setRoleId} />
        {current && !same ? <p className="m-0 text-[13px] text-slate">{t('from', { from: current.label, to: next?.label ?? '' })}</p> : null}
        {next && isAdmin(next) && !same ? <Banner tone="warning">{t('adminWarning')}</Banner> : null}
      </div>
    </Dialog>
  );
}
