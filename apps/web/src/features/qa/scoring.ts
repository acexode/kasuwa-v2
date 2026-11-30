/** Live score preview for the evaluation form. Mirrors the server's weighted scoring; the server's score is authoritative. */
export type Question = { id: string; text: string; type: 'yesno' | 'scale'; max: number; weight: number; autoFail: boolean };
export type Section = { id: string; title: string; weight: number; questions: Question[] };
export type AnswerValue = boolean | number | null;
export type Answers = Record<string, AnswerValue>;

const norm = (q: Question, v: AnswerValue): number | null => (v === null ? null : q.type === 'yesno' ? (v === true ? 1 : 0) : (v as number) / q.max);

export function previewScore(sections: Section[], answers: Answers): { score: number; autoFailed: boolean; unanswered: number } {
  let num = 0;
  let den = 0;
  let failed = false;
  let unanswered = 0;
  for (const s of sections) {
    let sn = 0;
    let sd = 0;
    for (const q of s.questions) {
      if (!(q.id in answers)) { unanswered++; continue; }
      const n = norm(q, answers[q.id]!);
      if (n === null) continue;
      if (q.autoFail && n === 0) failed = true;
      sn += n * q.weight;
      sd += q.weight;
    }
    if (sd > 0) { num += (sn / sd) * s.weight; den += s.weight; }
  }
  return { score: failed || den === 0 ? 0 : Math.round((num / den) * 10000) / 100, autoFailed: failed, unanswered };
}

export const blankQuestion = (id: string): Question => ({ id, text: '', type: 'yesno', max: 5, weight: 1, autoFail: false });
export const blankSection = (id: string): Section => ({ id, title: '', weight: 1, questions: [blankQuestion(`${id}q1`)] });
