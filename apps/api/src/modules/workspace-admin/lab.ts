/** Workspace-level feature toggles shown on the Lab settings page. Stored under `tenant.settings.lab`. */
export const LAB_FLAGS = [
  { key: 'ai-record-summaries', label: 'AI record summaries', description: 'Show an AI generated summary on record pages.', defaultOn: true },
  { key: 'kanban-wip-limits', label: 'Kanban WIP limits', description: 'Let board columns carry a work-in-progress limit.' },
  { key: 'command-menu-ask-ai', label: 'Ask AI in the command menu', description: 'Offer "Ask AI" from the command menu.', defaultOn: true },
  { key: 'workflow-versions-diff', label: 'Workflow version diff', description: 'Compare two workflow versions side by side.' },
  { key: 'timeline-grouping', label: 'Group timeline by day', description: 'Group timeline events under day headings.', defaultOn: true },
] as const;

export const LAB_KEYS: string[] = LAB_FLAGS.map((f) => f.key);

/** Listed so the page can show them, but nothing in the app reads them yet: they cannot be switched on. */
export const LAB_UNAVAILABLE: string[] = ['kanban-wip-limits', 'workflow-versions-diff'];

export function presentLab(settings: Record<string, unknown>) {
  const on = (settings.lab as Record<string, boolean> | undefined) ?? {};
  // Switches for features that already shipped default to on, so they don't disappear until a workspace opts out.
  return LAB_FLAGS.map(({ defaultOn, ...f }: { key: string; label: string; description: string; defaultOn?: boolean }) => {
    const available = !LAB_UNAVAILABLE.includes(f.key);
    return { ...f, available, enabled: available && (on[f.key] ?? defaultOn === true) };
  });
}

export const SECRET_NAME = /(key|secret|password|token|pass|private|credential)/i;

/** Masks secrets and URL credentials so the read-only config page is safe to show. */
export function redactConfig(name: string, value: unknown): string {
  const s = value === undefined || value === null ? '' : String(value);
  if (!s) return '';
  if (SECRET_NAME.test(name)) return '********';
  return s.replace(/(\w+:\/\/[^:/@\s]+):[^@/\s]+@/g, '$1:********@');
}
