import { z } from 'zod';

/** QA scorecards: pure schema, scoring and calibration maths. No I/O. */

const id = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);

export const QuestionSchema = z.object({
  id,
  text: z.string().min(1).max(500),
  type: z.enum(['yesno', 'scale']).default('yesno'),
  /** Highest value of a `scale` question (lowest is 0). */
  max: z.number().int().min(1).max(10).default(5),
  weight: z.number().min(0).max(1000).default(1),
  /** A failing answer (no, or 0) fails the whole evaluation regardless of the rest. */
  autoFail: z.boolean().default(false),
});
export const SectionSchema = z.object({ id, title: z.string().min(1).max(200), weight: z.number().min(0).max(1000).default(1), questions: z.array(QuestionSchema).min(1).max(100) });
export const SectionsSchema = z.array(SectionSchema).min(1).max(30).superRefine((sections, ctx) => {
  const seen = new Set<string>();
  for (const s of sections) for (const q of s.questions) {
    if (seen.has(q.id)) ctx.addIssue({ code: 'custom', message: `Duplicate question id "${q.id}"` });
    seen.add(q.id);
  }
});
export type Question = z.infer<typeof QuestionSchema>;
export type Section = z.infer<typeof SectionSchema>;

/** `null` marks a question as not applicable; a missing key means "not answered yet". */
export type AnswerValue = boolean | number | null;
export type Answers = Record<string, AnswerValue>;

export type SectionScore = { id: string; title: string; score: number | null };
export type ScoreResult = { score: number; autoFailed: boolean; failedQuestions: string[]; sections: SectionScore[]; unanswered: string[] };

/** 0..1 for an answer, or null for N/A. Throws on a value that does not fit the question type. */
export function normalise(q: Question, v: AnswerValue): number | null {
  if (v === null) return null;
  if (q.type === 'yesno') {
    if (typeof v !== 'boolean') throw new Error(`Question "${q.id}" takes yes or no`);
    return v ? 1 : 0;
  }
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > q.max) throw new Error(`Question "${q.id}" takes a number from 0 to ${q.max}`);
  return v / q.max;
}

/**
 * Weighted score 0-100. Within a section, question weights; across sections, section weights. N/A questions drop out of the
 * denominator and a section with nothing applicable drops out of the total. An auto-fail question answered at its minimum
 * fails the evaluation outright (score 0).
 */
export function scoreEvaluation(sections: Section[], answers: Answers): ScoreResult {
  const failed: string[] = [];
  const unanswered: string[] = [];
  const secScores: SectionScore[] = [];
  let num = 0;
  let den = 0;
  for (const s of sections) {
    let sn = 0;
    let sd = 0;
    for (const q of s.questions) {
      if (!(q.id in answers)) { unanswered.push(q.id); continue; }
      const n = normalise(q, answers[q.id]!);
      if (n === null) continue;
      if (q.autoFail && n === 0) failed.push(q.id);
      sn += n * q.weight;
      sd += q.weight;
    }
    const ss = sd > 0 ? sn / sd : null;
    secScores.push({ id: s.id, title: s.title, score: ss === null ? null : round(ss * 100) });
    if (ss !== null) { num += ss * s.weight; den += s.weight; }
  }
  const autoFailed = failed.length > 0;
  return { score: autoFailed || den === 0 ? 0 : round((num / den) * 100), autoFailed, failedQuestions: failed, sections: secScores, unanswered };
}

export const round = (n: number): number => Math.round(n * 100) / 100;

export type CalibrationEntry = { evaluatorId: string | null; score: number; answers: Answers };
export type CalibrationReport = {
  evaluators: number; meanScore: number | null; stdDev: number | null; range: number | null;
  questions: { id: string; text: string; spread: number; values: (number | null)[]; flagged: boolean }[];
};

/** How far evaluators disagree on the same call: overall score spread, plus per-question spread (flagged above 25 points of the scale). */
export function calibrationReport(sections: Section[], entries: CalibrationEntry[], flagAbove = 0.25): CalibrationReport {
  const scores = entries.map((e) => e.score);
  const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  const sd = mean === null ? null : Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length);
  const questions = sections.flatMap((s) => s.questions).map((q) => {
    const values = entries.map((e) => (q.id in e.answers ? normalise(q, e.answers[q.id]!) : null));
    const present = values.filter((v): v is number => v !== null);
    const spread = present.length > 1 ? Math.max(...present) - Math.min(...present) : 0;
    return { id: q.id, text: q.text, spread: round(spread), values, flagged: spread > flagAbove };
  });
  return {
    evaluators: entries.length, meanScore: mean === null ? null : round(mean), stdDev: sd === null ? null : round(sd),
    range: scores.length ? round(Math.max(...scores) - Math.min(...scores)) : null, questions,
  };
}

/** Deterministic PRNG (mulberry32) so a sampling run can be replayed from its seed. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Picks `percent`% of items (at least one when percent > 0 and items exist), at most `perAgentMax` per agent. */
export function sample<T extends { agentId: string | null }>(items: T[], percent: number, perAgentMax: number | null, rand: () => number): T[] {
  if (!items.length || percent <= 0) return [];
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  const target = Math.max(1, Math.round((items.length * percent) / 100));
  const perAgent = new Map<string, number>();
  const out: T[] = [];
  for (const it of shuffled) {
    if (out.length >= target) break;
    const key = it.agentId ?? '';
    if (perAgentMax !== null && (perAgent.get(key) ?? 0) >= perAgentMax) continue;
    perAgent.set(key, (perAgent.get(key) ?? 0) + 1);
    out.push(it);
  }
  return out;
}
