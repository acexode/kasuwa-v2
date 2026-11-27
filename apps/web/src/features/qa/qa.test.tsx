import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import qa from '../../../messages/en/qa.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { CalibrationView } from './calibration-page';
import { previewScore, type Section } from './scoring';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, qa };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

const sections: Section[] = [
  { id: 's1', title: 'Opening', weight: 1, questions: [{ id: 'q1', text: 'Greeted', type: 'yesno', max: 5, weight: 1, autoFail: false }, { id: 'q2', text: 'Verified identity', type: 'yesno', max: 5, weight: 1, autoFail: true }] },
  { id: 's2', title: 'Handling', weight: 3, questions: [{ id: 'q3', text: 'Empathy', type: 'scale', max: 4, weight: 2, autoFail: false }] },
];

describe('previewScore', () => {
  it('weights sections and questions, and drops N/A answers', () => {
    expect(previewScore(sections, { q1: true, q2: true, q3: 4 }).score).toBe(100);
    // s1 = 100 (weight 1), s2 = 50 (weight 3): (100 + 150) / 4
    expect(previewScore(sections, { q1: true, q2: false, q3: 2 }).autoFailed).toBe(true);
    expect(previewScore(sections, { q1: true, q2: true, q3: 2 }).score).toBe(62.5);
    expect(previewScore(sections, { q1: false, q2: null, q3: null }).score).toBe(0);
    expect(previewScore(sections, { q1: true }).unanswered).toBe(2);
  });

  it('an auto-fail question answered no fails the evaluation outright', () => {
    expect(previewScore(sections, { q1: true, q2: false, q3: 4 })).toMatchObject({ score: 0, autoFailed: true });
  });
});

describe('CalibrationView', () => {
  it('highlights the questions evaluators disagree on', async () => {
    server.use(noRefresh, http.get('/api/v1/qa/calibrations/cal1', () => HttpResponse.json({ data: {
      id: 'cal1', name: 'Week 48', status: 'OPEN', pending: 1, evaluations: [],
      report: { evaluators: 2, meanScore: 75, stdDev: 25, range: 50, questions: [{ id: 'q1', text: 'Greeted', spread: 0, values: [1, 1], flagged: false }, { id: 'q3', text: 'Empathy', spread: 0.75, values: [1, 0.25], flagged: true }] },
    } })));
    renderApp(<CalibrationView id="cal1" />, { msgs });
    expect(await screen.findByText('Week 48')).toBeTruthy();
    const flagged = screen.getByText('Empathy').closest('li')!;
    expect(flagged.getAttribute('data-flagged')).toBe('true');
    expect(screen.getByText('Greeted').closest('li')!.getAttribute('data-flagged')).toBe('false');
    expect(screen.getByText('Evaluators disagree')).toBeTruthy();
    expect(screen.getByText('1 evaluator still to submit')).toBeTruthy();
  });
});
