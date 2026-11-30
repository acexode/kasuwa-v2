import type { RequestContext } from '../../core/request-context/request-context';

export type ScoreSummary = {
  object: string;
  recordId: string;
  kind: 'LEAD' | 'DEAL' | 'ACCOUNT';
  score: number;
  grade: string;
  computedAt: string;
};

/**
 * Provided by W4-7. W4-1 (lead lists, assignment) and W4-4 (marketing) inject this token.
 * `null` means "no score yet or record not visible to the caller"; consumers must treat that as unscored, not as zero.
 */
export type ScoringPort = {
  getScore(ctx: RequestContext, object: string, id: string): Promise<ScoreSummary | null>;
};

export const SCORING_PORT = Symbol('SCORING_PORT');
