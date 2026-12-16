import { BroadcastsIcon } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { registerCommand } from '@/shell/registry/commands';

// Reached from the command palette (Ctrl/Cmd+K): the rail's icon set is design-owned, so no rail entry is added here.
const go = (path: string) => ({ push, close }: { push: (h: string) => void; close: () => void }) => {
  close();
  push(`/${getTenant()}${path}`);
};

const COMMANDS: [string, string, string, string[]][] = [
  ['reports', 'Campaign reports', '/campaign-reports', ['email', 'opens', 'clicks', 'click map', 'geography']],
  ['compare', 'Campaign reports: compare campaigns', '/campaign-reports/compare', ['side by side']],
  ['contact', 'Campaign reports: contact engagement history', '/campaign-reports/contact', ['engagement', 'history']],
  ['migration', 'Migration: bring data over from Zoho', '/migration', ['import', 'zoho', 'suppression', 'unsubscribed']],
];
for (const [id, label, path, keywords] of COMMANDS) registerCommand({ id: `campaign-reports.${id}`, label, keywords, group: 'Marketing', scope: 'global', icon: BroadcastsIcon, run: go(path) });
