import { describe, expect, it } from 'vitest';
import { calibrationReport, normalise, sample, scoreEvaluation, seededRandom, SectionsSchema, type Section } from './scoring';

const sections = (): Section[] =>
  SectionsSchema.parse([
    { id: 'open', title: 'Opening', weight: 1, questions: [{ id: 'greet', text: 'Greeted', weight: 1 }, { id: 'id', text: 'Verified identity', weight: 3, autoFail: true }] },
    { id: 'close', title: 'Closing', weight: 3, questions: [{ id: 'sum', text: 'Summarised', type: 'scale', max: 4, weight: 1 }] },
  ]);

describe('scoreEvaluation', () => {
  it('weights questions within sections and sections overall', () => {
    // opening: (1*1 + 0*... ) greet yes, id yes => 1.0 ; closing: 2/4 = 0.5 ; total (1*1 + 0.5*3)/4 = 62.5
    const r = scoreEvaluation(sections(), { greet: true, id: true, sum: 2 });
    expect(r.score).toBe(62.5);
    expect(r.autoFailed).toBe(false);
    expect(r.sections).toEqual([{ id: 'open', title: 'Opening', score: 100 }, { id: 'close', title: 'Closing', score: 50 }]);
  });

  it('drops N/A questions from the denominator and sections with nothing applicable from the total', () => {
    expect(scoreEvaluation(sections(), { greet: false, id: null, sum: null }).score).toBe(0);
    expect(scoreEvaluation(sections(), { greet: true, id: null, sum: null }).score).toBe(100);
  });

  it('fails the evaluation outright when an auto-fail question is failed', () => {
    const r = scoreEvaluation(sections(), { greet: true, id: false, sum: 4 });
    expect(r).toMatchObject({ score: 0, autoFailed: true, failedQuestions: ['id'] });
  });

  it('lists unanswered questions and scores 0 when nothing applies', () => {
    expect(scoreEvaluation(sections(), { greet: true }).unanswered).toEqual(['id', 'sum']);
    expect(scoreEvaluation(sections(), { greet: null, id: null, sum: null }).score).toBe(0);
  });

  it('rejects values that do not fit the question type', () => {
    expect(() => scoreEvaluation(sections(), { greet: 1 as unknown as boolean })).toThrow(/yes or no/);
    expect(() => scoreEvaluation(sections(), { sum: 9 })).toThrow(/0 to 4/);
    expect(normalise(sections()[1]!.questions[0]!, null)).toBeNull();
  });
});

describe('SectionsSchema', () => {
  it('rejects duplicate question ids across sections and empty sections', () => {
    expect(SectionsSchema.safeParse([{ id: 'a', title: 'A', questions: [{ id: 'q', text: 't' }] }, { id: 'b', title: 'B', questions: [{ id: 'q', text: 't' }] }]).success).toBe(false);
    expect(SectionsSchema.safeParse([{ id: 'a', title: 'A', questions: [] }]).success).toBe(false);
    expect(SectionsSchema.safeParse([]).success).toBe(false);
  });
});

describe('calibrationReport', () => {
  it('measures disagreement overall and per question', () => {
    const s = sections();
    const a = { greet: true, id: true, sum: 4 };
    const b = { greet: true, id: true, sum: 1 };
    const rep = calibrationReport(s, [{ evaluatorId: 'x', score: scoreEvaluation(s, a).score, answers: a }, { evaluatorId: 'y', score: scoreEvaluation(s, b).score, answers: b }]);
    expect(rep.evaluators).toBe(2);
    expect(rep.range).toBeGreaterThan(0);
    expect(rep.questions.find((q) => q.id === 'sum')).toMatchObject({ spread: 0.75, flagged: true });
    expect(rep.questions.find((q) => q.id === 'greet')).toMatchObject({ spread: 0, flagged: false });
  });
  it('handles no entries', () => {
    expect(calibrationReport(sections(), [])).toMatchObject({ evaluators: 0, meanScore: null, stdDev: null, range: null });
  });
});

describe('sampling', () => {
  const items = Array.from({ length: 100 }, (_, i) => ({ id: i, agentId: `a${i % 4}` }));
  it('draws the requested share, repeatably for a seed', () => {
    const a = sample(items, 10, null, seededRandom(7));
    expect(a).toHaveLength(10);
    expect(sample(items, 10, null, seededRandom(7)).map((x) => x.id)).toEqual(a.map((x) => x.id));
    expect(sample(items, 10, null, seededRandom(8)).map((x) => x.id)).not.toEqual(a.map((x) => x.id));
  });
  it('takes at least one when any percent is asked for, none for zero, and honours the per-agent cap', () => {
    expect(sample(items.slice(0, 3), 1, null, seededRandom(1))).toHaveLength(1);
    expect(sample(items, 0, null, seededRandom(1))).toEqual([]);
    expect(sample([], 50, null, seededRandom(1))).toEqual([]);
    const capped = sample(items, 50, 2, seededRandom(3));
    const per = new Map<string, number>();
    for (const c of capped) per.set(c.agentId, (per.get(c.agentId) ?? 0) + 1);
    expect(Math.max(...per.values())).toBeLessThanOrEqual(2);
    expect(capped.length).toBe(8);
  });
});
