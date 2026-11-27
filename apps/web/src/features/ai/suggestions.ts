import type { AiContext } from './context';

export type SuggestionKey = 'summariseView' | 'filterView' | 'createRecord' | 'findDuplicates' | 'summariseRecord' | 'draftWhatsapp' | 'whatChanged' | 'createTask' | 'summariseSelected' | 'updateBulk';
export type Suggestion = { key: SuggestionKey; /** i18n values for the label and prompt. */ count?: number };

/** Which starter prompts to offer: selection first, then a record page, then an index view, else general ones. */
export function suggestionsFor(ctx: AiContext, record: boolean): Suggestion[] {
  if (ctx.selection?.ids.length) return [{ key: 'summariseSelected', count: ctx.selection.ids.length }, { key: 'updateBulk', count: ctx.selection.ids.length }];
  if (record) return [{ key: 'summariseRecord' }, { key: 'draftWhatsapp' }, { key: 'whatChanged' }, { key: 'createTask' }];
  if (ctx.view) return [{ key: 'summariseView' }, { key: 'filterView' }, { key: 'createRecord' }, { key: 'findDuplicates' }];
  return [{ key: 'createRecord' }, { key: 'createTask' }];
}
