import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';

export type Thread = { id: string; title: string | null; ownerMemberId: string; updatedAt: string; shared?: boolean };
export type Skill = { id: string; name: string; label: string; description: string; body: string; isSystem: boolean; isActive: boolean; allowedRoleIds?: string[]; allowedTeamIds?: string[] };
export type ModelInfo = { id: string; provider: string; region: string; tier: 'fast' | 'smart'; label: string; contextWindow: number; creditsPer1kInput: number; creditsPer1kOutput: number; eligible: boolean; available: boolean; ownKey?: boolean };
export type AiSettings = {
  enabledModels: string[] | null;
  allowedProviders: string[] | null;
  allowedRegions: string[] | null;
  redactionEnabled: boolean;
  sensitiveFields: string[];
  cacheEnabled: boolean;
  auditRetentionDays: number;
  mcpClientEnabled: boolean;
  defaultSmartModel: string | null;
  defaultFastModel: string | null;
  /** Credits per month before AI stops for the workspace; null means no limit. */
  monthlyCreditLimit: number | null;
  /** Retry once on another allowed model when a call fails. */
  fallbackEnabled?: boolean;
  /** Provider keys the workspace brought itself: only the last four characters are known to the browser. */
  providerKeys?: Record<string, { last4: string; baseUrl?: string; model?: string }>;
};
export type AgentTrigger = { type: 'record_event'; event: string; object?: string; batchSeconds?: number } | { type: 'cron'; cron: string };
export type Agent = { id: string; name: string; prompt: string; modelTier: 'fast' | 'smart'; model: string | null; tools: string[]; responseSchema: Record<string, unknown> | null; roleId: string | null; triggers: AgentTrigger[]; isActive: boolean };
export type AgentRun = { id: string; status: string; trigger: unknown; output: unknown; error: string | null; created_at: string };
/** This month's AI use for the settings pages: spend by model, feature counts and tool calls over 30 days. */
export type AiUsage = {
  month: string;
  credits: { used: number; balance: number | null; currency: string; costMinor: number; limit: number | null; percentUsed: number | null; limitState: 'none' | 'ok' | 'warning' | 'reached' };
  counts: { chats: number; summaries: number; agentRuns: number };
  models: Array<{ model: string; credits: number; calls: number; costMinor: number }>;
  tools: Record<string, number>;
};
export type ToolRow = {
  name: string; description: string; kind: 'read' | 'write' | 'pause' | 'meta'; flag: string | null; source: 'builtin' | 'mcp';
  needsApproval: boolean; locked: boolean; enabled: boolean;
  /** What the tool does on its own, and the workspace override (default follows the tool). */
  defaultNeedsApproval?: boolean; approval?: 'default' | 'always' | 'never';
};
export type McpApiKey = { id: string; label: string; createdAt: string | null; revoked: boolean };
export type McpServer = { id: string; name: string; url: string; isActive: boolean; authType: string; tools: Array<{ name: string; description: string }>; lastSyncedAt: string | null };

/** Whether chat can answer: provider set up, credits left, and whether the caller can fix it. */
export type AiStatus = { configured: boolean; isAdmin: boolean; creditsExhausted: boolean; credits: { balance: number; valueMinor: number; currency: string } | null };

const unwrap = <T>(r: ItemResponse<T>) => r.data;

export const aiKeys = {
  threads: ['ai', 'threads'] as const,
  thread: (id: string) => ['ai', 'thread', id] as const,
  settings: ['ai', 'settings'] as const,
  models: ['ai', 'models'] as const,
  skills: ['ai', 'skills'] as const,
  agents: ['ai', 'agents'] as const,
  runs: (id: string) => ['ai', 'runs', id] as const,
  servers: ['ai', 'mcp-servers'] as const,
  status: ['ai', 'status'] as const,
  usage: ['ai', 'usage'] as const,
  tools: ['ai', 'tools'] as const,
  mcpKeys: ['ai', 'mcp-keys'] as const,
};

export const useThreads = () => useQuery({ queryKey: aiKeys.threads, queryFn: async () => unwrap(await api.get<ItemResponse<Thread[]>>('/ai/threads')) });
export const useAiStatus = () => useQuery({ queryKey: aiKeys.status, staleTime: 30_000, queryFn: async () => unwrap(await api.get<ItemResponse<AiStatus>>('/ai/status')) });
export const useSkills = () => useQuery({ queryKey: aiKeys.skills, queryFn: async () => unwrap(await api.get<ItemResponse<Skill[]>>('/ai/skills')) });
export const useModels = () => useQuery({ queryKey: aiKeys.models, queryFn: async () => unwrap(await api.get<ItemResponse<ModelInfo[]>>('/ai/models')) });
export const useAiSettings = () => useQuery({ queryKey: aiKeys.settings, queryFn: async () => unwrap(await api.get<ItemResponse<AiSettings>>('/ai/settings')) });
export const useAgents = () => useQuery({ queryKey: aiKeys.agents, queryFn: async () => unwrap(await api.get<ItemResponse<Agent[]>>('/ai/agents')) });
export const useAgentRuns = (id: string | null) => useQuery({ queryKey: aiKeys.runs(id ?? ''), enabled: !!id, queryFn: async () => unwrap(await api.get<ItemResponse<AgentRun[]>>(`/ai/agents/${id}/runs`)) });
export const useMcpServers = () => useQuery({ queryKey: aiKeys.servers, queryFn: async () => unwrap(await api.get<ItemResponse<McpServer[]>>('/mcp/servers')) });

export const useAiUsage = () => useQuery({ queryKey: aiKeys.usage, queryFn: async () => unwrap(await api.get<ItemResponse<AiUsage>>('/ai/usage')) });
export const useAiTools = () => useQuery({ queryKey: aiKeys.tools, queryFn: async () => unwrap(await api.get<ItemResponse<ToolRow[]>>('/ai/tools')) });
export const useMcpKeys = () => useQuery({ queryKey: aiKeys.mcpKeys, queryFn: async () => unwrap(await api.get<ItemResponse<McpApiKey[]>>('/mcp/api-keys')) });

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<AiSettings>) => unwrap(await api.put<ItemResponse<AiSettings>>('/ai/settings', patch)),
    onSuccess: (data) => {
      qc.setQueryData(aiKeys.settings, data);
      void qc.invalidateQueries({ queryKey: aiKeys.models });
      void qc.invalidateQueries({ queryKey: aiKeys.usage });
    },
  });
}

export function useSaveSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: { name: string; label: string; description: string; body: string; isActive: boolean; allowedRoleIds?: string[]; allowedTeamIds?: string[] }) => api.put(`/ai/skills/${s.name}`, { label: s.label, description: s.description, body: s.body, isActive: s.isActive, allowedRoleIds: s.allowedRoleIds ?? [], allowedTeamIds: s.allowedTeamIds ?? [] }),
    onSuccess: () => qc.invalidateQueries({ queryKey: aiKeys.skills }),
  });
}

export function useDeleteSkill() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (name: string) => api.delete(`/ai/skills/${name}`), onSuccess: () => qc.invalidateQueries({ queryKey: aiKeys.skills }) });
}

export function useSaveAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: Partial<Agent> & { name: string }) => (a.id ? unwrap(await api.patch<ItemResponse<Agent>>(`/ai/agents/${a.id}`, a)) : unwrap(await api.post<ItemResponse<Agent>>('/ai/agents', a))),
    onSuccess: () => qc.invalidateQueries({ queryKey: aiKeys.agents }),
  });
}

export function useDeleteAgent() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.delete(`/ai/agents/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: aiKeys.agents }) });
}

export function useRunAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; input?: unknown }) => unwrap(await api.post<ItemResponse<{ runId: string; status: string }>>(`/ai/agents/${v.id}/run`, { input: v.input })),
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: aiKeys.runs(v.id) }),
  });
}

export function useAddMcpServer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (s: { name: string; url: string; auth?: { type: 'bearer'; token: string } | { type: 'none' } }) => unwrap(await api.post<ItemResponse<McpServer>>('/mcp/servers', s)),
    onSuccess: () => qc.invalidateQueries({ queryKey: aiKeys.servers }),
  });
}

export function useSyncMcpServer() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.post(`/mcp/servers/${id}/sync`), onSuccess: () => qc.invalidateQueries({ queryKey: aiKeys.servers }) });
}

export function useDeleteMcpServer() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.delete(`/mcp/servers/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: aiKeys.servers }) });
}
