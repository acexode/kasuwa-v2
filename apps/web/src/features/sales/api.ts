import type { Money } from '@/lib/contracts';
import { api } from '@/lib/api';

export type Totals = Record<string, string>;
export type Stage = {
  id: string; key: string; name: string; probability: number; type: 'OPEN' | 'WON' | 'LOST'; rotAfterDays: number | null;
  color: string | null; checklist: { id: string; label: string }[]; tips: string | null; position: number;
  /** Deal field API names that must be filled before a deal may enter this stage. */
  requiredFields: string[];
};
export type Pipeline = { id: string; name: string; description: string | null; isDefault: boolean; isActive: boolean; blueprintId: string | null; stages: Stage[] };
export type BoardStage = Stage & { count: number; rottingCount: number; total: Totals; weighted: Totals };
export type Board = { pipeline: { id: string; name: string; isDefault: boolean }; stages: BoardStage[] };

export type HierarchyNode = {
  id: string; name: string; accountType: string; depth: number;
  own: { contacts: number; openDeals: number; openAmount: Totals; wonAmount: Totals };
  rollup: { accounts: number; contacts: number; openDeals: number; openAmount: Totals; wonAmount: Totals };
  children: HierarchyNode[];
};
export type Hierarchy = { rootId: string; ancestors: { id: string; name: string }[]; tree: HierarchyNode };

export type MapNode = { personId: string; name: string; jobTitle: string | null; influence: string | null; isPrimary: boolean; roles: { id: string; role: string | null; influence: string | null }[] };
export type RelationshipMap = { nodes: MapNode[]; edges: { from: string; to: string; type: 'reportsTo' }[] };

export type Summary = {
  openDeals: { count: number; amount: Totals; items: { id: string; name: string; stage: string; amount: Money | null; isRotting: boolean }[] };
  lastContact: { at: string; kind: string } | null;
  contactCount?: number;
  openTickets: { configured: boolean; count?: number };
  consent: { configured: boolean; channels?: Record<string, boolean> };
  score: { score: number; grade?: string } | null;
};

export type Guidance = {
  stage: string; stageName?: string; tips: string | null;
  checklist: { id: string; label: string; done: boolean }[]; progress: { done: number; total: number };
};

export type ConvertPreview = {
  isConverted: boolean;
  mapped: { person: Record<string, unknown>; company: Record<string, unknown>; opportunity: Record<string, unknown> };
  candidates: { person: { id: string; score: number }[]; company: { id: string; score: number }[] };
};
export type ConvertResult = { leadId: string; personId: string | null; companyId: string | null; opportunityId: string | null; linked: { person: boolean; company: boolean } };

export type AssignmentRule = {
  id: string; name: string; isActive: boolean; method: 'ROUND_ROBIN' | 'LOAD_BALANCED' | 'TERRITORY' | 'SKILL';
  criteria: Record<string, unknown> | null; config: { memberIds?: string[]; skill?: string } | null; position: number;
};
export type FieldMapping = { id: string; sourceField: string; targetObject: string; targetField: string };

type D<T> = { data: T };
export const sales = {
  pipelines: (includeInactive = false) => api.get<D<Pipeline[]>>('/sales/pipelines', { query: includeInactive ? { includeInactive: 'true' } : undefined }).then((r) => r.data),
  board: (id: string) => api.get<D<Board>>(`/sales/pipelines/${id}/board`).then((r) => r.data),
  createPipeline: (body: unknown) => api.post<D<Pipeline>>('/sales/pipelines', body).then((r) => r.data),
  updatePipeline: (id: string, body: unknown) => api.patch<D<Pipeline>>(`/sales/pipelines/${id}`, body).then((r) => r.data),
  replaceStages: (id: string, stages: unknown) => api.put<D<Pipeline>>(`/sales/pipelines/${id}/stages`, { stages }).then((r) => r.data),
  deletePipeline: (id: string) => api.delete(`/sales/pipelines/${id}`),
  hierarchy: (id: string) => api.get<D<Hierarchy>>(`/sales/accounts/${id}/hierarchy`).then((r) => r.data),
  relationshipMap: (object: 'accounts' | 'opportunities', id: string) => api.get<D<RelationshipMap>>(`/sales/${object}/${id}/relationship-map`).then((r) => r.data),
  summary: (object: 'accounts' | 'contacts', id: string) => api.get<D<Summary>>(`/sales/${object}/${id}/summary`).then((r) => r.data),
  guidance: (id: string) => api.get<D<Guidance>>(`/sales/opportunities/${id}/guidance`).then((r) => r.data),
  tick: (id: string, item: string, done: boolean) => api.put<D<Guidance>>(`/sales/opportunities/${id}/guidance/${item}`, { done }).then((r) => r.data),
  preview: (leadId: string) => api.get<D<ConvertPreview>>(`/leads/${leadId}/convert-preview`).then((r) => r.data),
  convert: (leadId: string, body: unknown) => api.post<D<ConvertResult>>(`/leads/${leadId}/convert`, body).then((r) => r.data),
  rerun: () => api.post<D<{ considered: number; assigned: number; unchanged: number }>>('/leads/assign/rerun', {}).then((r) => r.data),
};
