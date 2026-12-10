import { useMutation, useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/** GET /documents/templates/:id/fields -> { data: { fields: string[], targetObject: string | null } }. */
export type TemplateFields = { fields: string[]; targetObject: string | null };
/** POST /documents/preview { templateId, object, recordId } -> { data: RenderedDocument } (apps/api documents/template.ts). */
export type RenderedBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string; align: 'left' | 'center' | 'right'; bold: boolean }
  | { type: 'table'; columns: { header: string; align: 'left' | 'right'; width?: number }[]; rows: string[][]; footer: { label: string; value: string }[] }
  | { type: 'pagebreak' }
  | { type: 'signature'; role: string; label: string };
export type RenderedDocument = { blocks: RenderedBlock[]; missing: string[] };
/** POST /documents/templates/validate { blocks } -> { data: { fields: string[], blocks: number } }. */
export type TemplateCheck = { fields: string[]; blocks: number };

export const useTemplateFields = (templateId: string) =>
  useQuery({ queryKey: qk(getTenant(), 'documents', 'template-fields', templateId), queryFn: async () => (await api.get<{ data: TemplateFields }>(`/documents/templates/${templateId}/fields`)).data });

export const useDocumentPreview = (templateId: string, object: string, recordId: string) =>
  useQuery({
    queryKey: qk(getTenant(), 'documents', 'preview', templateId, object, recordId),
    retry: false,
    queryFn: async () => (await api.post<{ data: RenderedDocument }>('/documents/preview', { templateId, object, recordId })).data,
  });

/** Reads the template's stored blocks (GET /records/documentTemplate/:id), then POST /documents/templates/validate. */
export function useValidateTemplate(templateId: string) {
  return useMutation({
    mutationFn: async (): Promise<TemplateCheck> => {
      const tpl = (await api.get<{ data: { body?: unknown } }>(`/records/documentTemplate/${templateId}`)).data;
      return (await api.post<{ data: TemplateCheck }>('/documents/templates/validate', tpl.body ?? { blocks: [] })).data;
    },
  });
}
