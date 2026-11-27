// Mirrors the /apps API (apps/api/src/modules/apps). Replace with shared contracts after the wave-1 merge.
export type RequestedPermissions = {
  flags: string[];
  objectAccess: { object: string; actions: string[] }[];
  broad: string[];
  network: string[];
  secrets: string[];
};

export type Billing =
  | { model: 'free' }
  | { model: 'recurring'; amountMinor: number; currencyCode: string; interval: 'month' | 'year'; perSeat: boolean }
  | { model: 'metered'; unit: string; creditsPerUnit: number };

export type InstalledApp = {
  id: string; slug: string; name: string; version: string; status: string; error: string | null;
  health: { ok: boolean; message?: string; checkedAt: string } | null; installedAt: string | null; icon: string | null;
  permissions: RequestedPermissions | null;
};

export type VariableView = { key: string; description?: string; type: string; scope: string; isSecret: boolean; isRequired: boolean; hasValue: boolean; value: string | null };

export type InstalledAppDetail = {
  id: string; slug: string; version: string; status: string; name: string; description: string;
  variables: VariableView[]; permissions: RequestedPermissions | null;
  functions: { name: string; universalId: string; triggers: string[] }[];
  frontComponents: { name: string; universalId: string; slots: string[] }[];
  billing: Billing;
};

export type AppJob = { id: string; installationId: string; kind: string; status: 'queued' | 'running' | 'succeeded' | 'failed'; fromVersion: string | null; toVersion: string | null; error: string | null; createdAt: string; finishedAt: string | null };

export type FunctionLog = { id: string; functionName: string; trigger: string; status: 'ok' | 'error' | 'timeout'; durationMs: number; createdAt: string; error: string | null; logs: { level: string; message: string }[] };

export type Listing = { slug: string; name: string; description: string; source: 'npm' | 'bundled'; version: string | null; author: string | null; icon: string | null; category: string | null; homepage: string | null; isFeatured: boolean; billing: Billing };
export type ListingDetail = Listing & { installable: boolean; permissions: RequestedPermissions | null; contents: { objects: string[]; functions: string[]; frontComponents: number; variables: { key: string; isSecret: boolean; isRequired: boolean }[] } | null };

export type InstallPreview = {
  app: { slug: string; name: string; description: string; version: string; billing: Billing };
  permissions: RequestedPermissions;
  variables: { key: string; description?: string; type: string; scope: string; isSecret: boolean; isRequired: boolean }[];
  diff: { changes: { collection: string; label: string; op: string; destructive: boolean }[] };
  installedVersion: string | null;
};

export type Registration = { id: string; slug: string; name: string; description: string; sourceType: string; latestVersion: string | null; isPublic: boolean; isFeatured: boolean };
