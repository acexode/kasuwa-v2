'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { isHttpUrl } from '@/lib/validate';
import { aiKeys } from '@/features/ai/api';
import { Labelled, YouInput } from '../you-ui';

/** Add, replace or remove the workspace's own key for one provider. The key is write-only: afterwards only its last four characters show. */
export function ProviderKeyDialog({ provider, name, open, onOpenChange, current }: { provider: string; name: string; open: boolean; onOpenChange: (v: boolean) => void; current?: { last4: string; baseUrl?: string; model?: string } }) {
  const t = useTranslations('w23d.ai.keyDialog');
  const qc = useQueryClient();
  const own = provider === 'openai-compatible';
  const askConfirm = useConfirm();
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(current?.baseUrl ?? '');
  const [model, setModel] = useState(current?.model ?? '');
  const urlOk = !own || (baseUrl.trim() !== '' && isHttpUrl(baseUrl));
  const refresh = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: aiKeys.settings }), qc.invalidateQueries({ queryKey: aiKeys.models })]);
    setApiKey('');
    onOpenChange(false);
  };
  const save = useMutation({
    mutationFn: () => api.put(`/ai/provider-keys/${provider}`, { apiKey: apiKey.trim(), ...(own ? { baseUrl: baseUrl.trim(), ...(model.trim() ? { model: model.trim() } : {}) } : {}) }),
    onSuccess: async () => { await refresh(); notify.success(t('saved', { name })); },
    onError: (e) => notify.error(e),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/ai/provider-keys/${provider}`),
    onSuccess: async () => { await refresh(); notify.success(t('removed', { name })); },
    onError: (e) => notify.error(e),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('title', { name })}
      footer={
        <>
          {current ? <Button variant="danger" loading={remove.isPending} onClick={async () => { if (await askConfirm({ title: t('removeTitle', { name }), description: t('removeBody'), danger: true })) remove.mutate(); }}>{t('remove')}</Button> : null}
          <Button variant="primary" loading={save.isPending} disabled={apiKey.trim().length < 8 || !urlOk} onClick={() => save.mutate()}>{t('save')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[13px] text-slate">{current ? t('currentHint', { last4: current.last4 }) : t('help')}</p>
        {own ? <Labelled label={t('baseUrl')} error={!baseUrl.trim() || isHttpUrl(baseUrl) ? undefined : t('badUrl')}>{(id) => <YouInput id={id} value={baseUrl} placeholder="https://llm.example.com/v1" onChange={(e) => setBaseUrl(e.target.value)} />}</Labelled> : null}
        <Labelled label={t('apiKey')} hint={t('apiKeyHint')}>{(id) => <YouInput id={id} type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />}</Labelled>
        {own ? <Labelled label={t('model')}>{(id) => <YouInput id={id} value={model} onChange={(e) => setModel(e.target.value)} />}</Labelled> : null}
      </div>
    </Dialog>
  );
}
