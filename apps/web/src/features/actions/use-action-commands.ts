'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef } from 'react';
import { useCommands, useCommandScope, type Command, type CommandScope } from '@/shell/registry/commands';
import { setCommandTarget } from './command-target';
import type { ActionDef } from './use-record-actions';

/**
 * Publish the current record / selection actions as commands in the menu. Command identity is stable
 * (keyed by action ids and count), and `run` always calls the latest closure.
 */
export function useActionCommands(scope: Extract<CommandScope, 'record' | 'selection'>, actions: ActionDef[], count: number, target?: { object: string; ids: string[] }) {
  const t = useTranslations('actions');
  const group = t(scope === 'record' ? 'groupRecord' : 'groupSelection');
  const latest = useRef(actions);
  useEffect(() => { latest.current = actions; });
  const key = actions.map((a) => `${a.id}:${a.label}`).join('|');
  const list = useMemo<Command[]>(
    () =>
      actions.map((a) => ({
        id: `actions.${scope}.${a.id}`,
        label: count > 1 && scope === 'selection' ? `${a.label} (${count})` : a.label,
        icon: a.icon,
        scope,
        group,
        keywords: [scope],
        run: ({ close }) => {
          close();
          return void latest.current.find((x) => x.id === a.id)?.run();
        },
      })),
    // actions are tracked through `key`; run reads the latest ref.
    [key, scope, group, count],
  );
  useCommands(list);
  const idsKey = target?.ids.join(',') ?? '';
  useEffect(() => {
    if (!target || !target.ids.length) return;
    setCommandTarget(scope, { object: target.object, ids: target.ids });
    return () => setCommandTarget(scope, null);
    // ids tracked through idsKey.
  }, [scope, target?.object, idsKey]);
  useCommandScope(scope, actions.length > 0);
}
