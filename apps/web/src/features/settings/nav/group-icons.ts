/**
 * The nine groups of the Settings design (settings family, page 000), each with its own icon from the Kasuwa set.
 * The registry still has three groups (user, workspace, other) and no group-icon field, so these are not shown yet;
 * the Settings restyle uses them when it moves to the nine-group navigation.
 */
export const SETTINGS_GROUP_ICONS = {
  you: 'settings-you',
  workspace: 'settings-workspace',
  data: 'settings-data',
  channels: 'settings-channels',
  layouts: 'settings-layouts',
  ai: 'settings-ai',
  integrations: 'settings-integrations',
  compliance: 'settings-compliance',
  'instance-admin': 'settings-instance-admin',
} as const;
