'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef } from 'react';
import { useCommands, useCommandScope, type Command, type CommandScope } from '@/shell/registry/commands';
import type { ActionDef } from './use-record-actions';

/**
 * Publish the current record / selection actions as commands in the menu. Command identity is stable
 * (keyed by action ids and count), and `run` always calls the latest closure.
 */
export function useActionCommands(scope: Extract<CommandScope, 'record' | 'selection'>, actions: ActionDef[], count: number) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actions are tracked through `key`; run reads the ref.
    [key, scope, group, count],
  );
  useCommands(list);
  useCommandScope(scope, actions.length > 0);
}
