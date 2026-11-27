export type TimelineActivityType = {
  /** Dotted name stored in `timeline_activity.name`, e.g. `note.linked` or `workflow.run.completed`. */
  name: string;
  label: string;
  icon?: string;
};

/** Suffix types that apply to every object (`company.created`, `person.updated`, ...). */
const OBJECT_SUFFIXES: TimelineActivityType[] = [
  { name: 'created', label: 'Created', icon: 'plus' },
  { name: 'updated', label: 'Updated', icon: 'pencil' },
  { name: 'deleted', label: 'Deleted', icon: 'trash' },
  { name: 'restored', label: 'Restored', icon: 'undo' },
];

// Names for link activities follow the foundation subscriber (`linked-note.created`, ...).
const LINK_TYPES: TimelineActivityType[] = [
  { name: 'linked-note.created', label: 'Note added', icon: 'sticky-note' },
  { name: 'linked-note.removed', label: 'Note removed', icon: 'sticky-note' },
  { name: 'linked-task.created', label: 'Task added', icon: 'check-square' },
  { name: 'linked-task.removed', label: 'Task removed', icon: 'check-square' },
  { name: 'linked-attachment.created', label: 'File attached', icon: 'paperclip' },
  { name: 'comment.added', label: 'Comment added', icon: 'message-square' },
];

const registered = new Map<string, TimelineActivityType>();
for (const t of LINK_TYPES) registered.set(t.name, t);

/**
 * Other streams call this at module init to add their own activity types
 * (e.g. S5 `workflow.run.completed`, S6 `email.received`). Re-registering a name replaces it.
 */
export function registerTimelineActivityType(type: TimelineActivityType): void {
  if (!/^[a-z][a-zA-Z0-9-]*(\.[a-z][a-zA-Z0-9-]*)+$/.test(type.name)) {
    throw new Error(`Timeline activity type "${type.name}" must be dotted, e.g. "email.received"`);
  }
  registered.set(type.name, type);
}

export function listRegisteredTimelineTypes(objectApiNames: string[] = []): TimelineActivityType[] {
  const perObject = objectApiNames.flatMap((o) => OBJECT_SUFFIXES.map((s) => ({ name: `${o}.${s.name}`, label: s.label, icon: s.icon })));
  return [...perObject, ...registered.values()];
}

export function isKnownTimelineType(name: string, objectApiNames: string[]): boolean {
  if (registered.has(name)) return true;
  const [obj, suffix] = name.split('.');
  return !!obj && objectApiNames.includes(obj) && OBJECT_SUFFIXES.some((s) => s.name === suffix);
}
