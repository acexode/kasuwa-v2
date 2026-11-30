import { ListChecks } from 'lucide-react';
import { registerCommand } from '@/shell/registry/commands';
import './rail-items';

// "My tasks" is a first-class destination: command + shortcut. The sidebar menu itself is data-driven (use-navigation.ts).
registerCommand({
  id: 'tasks.mine',
  label: 'Go to my tasks',
  group: 'Navigate',
  scope: 'global',
  icon: ListChecks,
  keywords: ['todo', 'tasks', 'reminders'],
  shortcut: 'g t',
  run: ({ close, push, tenant }) => {
    close();
    if (tenant) push(`/${tenant}/tasks`);
  },
});
