import { useSampleMutation, useSampleQuery } from '../sample';
import { SAMPLE_PREVIEW, SAMPLE_TEMPLATE_FIELDS } from './document-preview.fixtures';

/** Mirrors GET /documents/templates/:id/fields -> { data: { fields: string[], targetObject: string | null } }. */
export type TemplateFields = { fields: string[]; targetObject: string | null };
/** Mirrors POST /documents/preview { templateId, object, recordId } -> { data: RenderedDocument } (apps/api documents/template.ts). */
export type RenderedBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string; align: 'left' | 'center' | 'right'; bold: boolean }
  | { type: 'table'; columns: { header: string; align: 'left' | 'right'; width?: number }[]; rows: string[][]; footer: { label: string; value: string }[] }
  | { type: 'pagebreak' }
  | { type: 'signature'; role: string; label: string };
export type RenderedDocument = { blocks: RenderedBlock[]; missing: string[] };
/** Mirrors POST /documents/templates/validate { blocks } -> { data: { fields: string[], blocks: number } }. */
export type TemplateCheck = { fields: string[]; blocks: number };

export const useTemplateFields = (templateId: string) =>
  useSampleQuery<TemplateFields>(['template-fields', templateId], () => ({ populated: SAMPLE_TEMPLATE_FIELDS, empty: { fields: [], targetObject: null } }));

export const useDocumentPreview = (templateId: string, object: string, recordId: string) =>
  useSampleQuery<RenderedDocument>(['document-preview', templateId, object, recordId], () => ({ populated: SAMPLE_PREVIEW, empty: { blocks: [], missing: [] } }));

export function useValidateTemplate(templateId: string) {
  return useSampleMutation<TemplateCheck, void, TemplateCheck>(['template-check', templateId], () => {
    const result = { fields: SAMPLE_TEMPLATE_FIELDS.fields, blocks: SAMPLE_PREVIEW.blocks.length };
    return { next: result, result };
  });
}
