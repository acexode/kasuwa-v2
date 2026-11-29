import { renderTemplate, type ScriptGraphT, type ScriptNodeT } from '../scripting/graph';
import type { TranscriptLine } from './review.logic';

/**
 * Automatic compliance checks: did the agent say what the script that ran told them to say? Pure and deterministic.
 * A model may be asked about borderline matches (see the service), but nothing here depends on one.
 */

/** Share of the expected words that must be heard for a step to count as read. */
export const PASS_OVERLAP = 0.8;
/** Between this and PASS_OVERLAP the match is borderline: a second opinion may decide, otherwise it is only a warning. */
export const BORDERLINE_OVERLAP = 0.5;
/** An agent may split a statement over this many consecutive lines. */
const MAX_WINDOW = 3;

export type StepKind = 'notice' | 'id_check';
export type CheckStep = { id: string; kind: StepKind; name: string; /** The step's text in the base language and every translation. */ expected: { language: string; text: string }[]; keywords: boolean };
export type Verdict = 'pass' | 'borderline' | 'miss';
export type Closest = { text: string; atMs: number | null };
export type StepResult = { step: CheckStep; verdict: Verdict; score: number; language: string | null; expected: string; closest: Closest | null };
export type FlagDraft = { kind: 'notice_not_played' | 'id_check_skipped'; severity: 'critical' | 'warning'; atMs: number | null; evidence: Record<string, unknown> };

/** Lower case, accents and punctuation removed, so "Vous êtes enregistré." and "vous etes enregistre" compare equal. */
export function normalise(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

export const tokens = (text: string): string[] => normalise(text).split(' ').filter(Boolean);

/** One edit apart (insert, delete or swap a letter): speech-to-text drops and swaps letters, so near-equal long words count as equal. */
function nearlyEqual(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  return long.slice(i + 1) === short.slice(i);
}

/** Share of the expected words present in what was heard (each heard word is used once). */
export function overlap(expected: string, heard: string): number {
  const want = tokens(expected);
  if (want.length === 0) return 1;
  const pool = tokens(heard);
  let hit = 0;
  for (const w of want) {
    const at = pool.findIndex((h) => nearlyEqual(w, h));
    if (at >= 0) { hit++; pool.splice(at, 1); }
  }
  return hit / want.length;
}

const IDENTITY = /\b(identity|identite|verify|verification|verifier|verified|id check|date of birth|dob|date de naissance|security question|passcode|account number|full name|nom complet|confirm your name|confirm your identity)\b/;
const QUESTION_WORDS = /^(what|whats|can|could|may|would|will|do|does|is|are|please|kindly|confirm|verify|state|tell|give|quel|quelle|pouvez|peut|est|ki|wetin|abeg)\b/;

const ids = (n: ScriptNodeT): string[] => {
  const parts: string[] = [n.name ?? ''];
  if ('title' in n) parts.push(n.title);
  if ('text' in n && n.text) parts.push(n.text);
  if (n.type === 'question') parts.push(n.variable);
  if (n.type === 'branch') parts.push(n.variable);
  if (n.type === 'form') parts.push(...n.fields.flatMap((f) => [f.label, f.field]));
  return parts;
};

const isIdentityStep = (n: ScriptNodeT): boolean => (n.type === 'form' || n.type === 'branch' || n.type === 'question') && IDENTITY.test(normalise(ids(n).join(' ')));
const isNoticeStep = (n: ScriptNodeT): boolean => n.type === 'compliance' || n.type === 'consent' || ((n.type === 'say') && n.verbatim === true);

const texts = (n: ScriptNodeT, g: ScriptGraphT): { language: string; text: string }[] => {
  const base = 'text' in n && n.text ? n.text : n.type === 'form' ? [n.title, ...n.fields.map((f) => f.label)].join(' ') : n.type === 'branch' ? n.variable.replace(/[._]/g, ' ') : '';
  const out = base ? [{ language: 'base', text: renderTemplate(base, {}) }] : [];
  for (const [lang, map] of Object.entries(g.translations ?? {})) if (map[n.id]) out.push({ language: lang, text: renderTemplate(map[n.id]!, {}) });
  return out.filter((t) => tokens(t.text).length > 0);
};

/** The steps worth checking in the script that ran: verbatim statements and the identity check, limited to the steps the agent actually reached. */
export function stepsToCheck(graph: ScriptGraphT, path: string[]): CheckStep[] {
  const reached = new Set(path);
  const out: CheckStep[] = [];
  for (const n of graph.nodes) {
    if (!reached.has(n.id)) continue;
    const kind: StepKind | null = isNoticeStep(n) ? 'notice' : isIdentityStep(n) ? 'id_check' : null;
    if (!kind) continue;
    const expected = texts(n, graph);
    if (expected.length === 0) continue;
    out.push({ id: n.id, kind, name: n.name ?? ('title' in n ? n.title : n.id), expected, keywords: kind === 'id_check' });
  }
  return out;
}

/** The agent's lines in order, each also joined with the next one or two (a statement is often split over lines). */
function windows(lines: TranscriptLine[]): Closest[] {
  const agent = lines.filter((l) => l.speaker === 'agent' && l.text.trim());
  const out: Closest[] = [];
  for (let i = 0; i < agent.length; i++) {
    for (let w = 1; w <= MAX_WINDOW && i + w <= agent.length; w++) {
      out.push({ text: agent.slice(i, i + w).map((l) => l.text.trim()).join(' '), atMs: agent[i]!.atMs ?? null });
    }
  }
  return out;
}

const asksQuestion = (line: string): boolean => line.includes('?') || QUESTION_WORDS.test(normalise(line));

/** Pure: how well one step was covered by the agent's lines, in the language that fits best. */
export function matchStep(step: CheckStep, lines: TranscriptLine[]): StepResult {
  const heard = windows(lines);
  let best: { score: number; language: string; expected: string; closest: Closest | null } = { score: 0, language: step.expected[0]!.language, expected: step.expected[0]!.text, closest: null };
  for (const e of step.expected) {
    for (const h of heard) {
      const s = overlap(e.text, h.text);
      if (s > best.score || (s === best.score && best.closest === null)) best = { score: s, language: e.language, expected: e.text, closest: h };
    }
  }
  // An identity check is a question, not a script to recite: any identity question the agent asked counts.
  if (step.keywords) {
    const asked = lines.find((l) => l.speaker === 'agent' && IDENTITY.test(normalise(l.text)));
    if (asked) {
      const pass = asksQuestion(asked.text);
      const score = pass ? Math.max(best.score, PASS_OVERLAP) : Math.max(best.score, BORDERLINE_OVERLAP);
      if (score > best.score) best = { ...best, score, closest: { text: asked.text.trim(), atMs: asked.atMs ?? null } };
    }
  }
  const verdict: Verdict = best.score >= PASS_OVERLAP ? 'pass' : best.score >= BORDERLINE_OVERLAP ? 'borderline' : 'miss';
  return { step, verdict, score: Math.round(best.score * 100) / 100, language: best.language, expected: best.expected, closest: best.closest };
}

export const checkTranscript = (steps: CheckStep[], lines: TranscriptLine[]): StepResult[] => steps.map((s) => matchStep(s, lines));

/**
 * Pure: turns step results into at most one flag per kind. A miss is critical; a borderline match is a warning (the service may
 * settle it with a second opinion before it gets here). Evidence carries the expected line and the closest line heard.
 */
export function flagsFromResults(results: StepResult[]): FlagDraft[] {
  const out: FlagDraft[] = [];
  for (const kind of ['notice', 'id_check'] as const) {
    const bad = results.filter((r) => r.step.kind === kind && r.verdict !== 'pass');
    if (bad.length === 0) continue;
    const worst = [...bad].sort((a, b) => a.score - b.score)[0]!;
    out.push({
      kind: kind === 'notice' ? 'notice_not_played' : 'id_check_skipped',
      severity: bad.some((r) => r.verdict === 'miss') ? 'critical' : 'warning',
      atMs: worst.closest?.atMs ?? null,
      evidence: {
        steps: bad.map((r) => ({ stepId: r.step.id, step: r.step.name, verdict: r.verdict, score: r.score, language: r.language, expected: r.expected, closest: r.closest })),
        expected: worst.expected, closest: worst.closest, score: worst.score, method: 'tokens',
      },
    });
  }
  return out;
}
