import { describe, expect, it } from 'vitest';
import { signSurveyToken, verifySurveyToken } from '../surveys/survey-token';
import { extractArticleRefs } from './article-links';
import { citedSources } from './answer-bot.service';
import { cosine, EMBED_DIM, fuse, hashEmbed, slugify, toTsQueryText, toVectorLiteral, tokenize } from './embedding';
import { canApprove, nextStatus } from './workflow';

describe('hash embedding', () => {
  it('is deterministic, fixed-size and unit length', () => {
    const a = hashEmbed('How do I reset my password?');
    expect(a).toHaveLength(EMBED_DIM);
    expect(hashEmbed('How do I reset my password?')).toEqual(a);
    expect(Math.sqrt(a.reduce((s, x) => s + x * x, 0))).toBeCloseTo(1, 5);
  });
  it('ranks overlapping text above unrelated text', () => {
    const q = hashEmbed('refund for returned item');
    const near = hashEmbed('Refund policy: refunds are issued after we receive the returned item');
    const far = hashEmbed('Office opening hours and holiday calendar');
    expect(cosine(q, near)).toBeGreaterThan(cosine(q, far) + 0.1);
  });
  it('handles empty and accented input', () => {
    expect(hashEmbed('').every((x) => x === 0)).toBe(true);
    expect(tokenize('Délais de livraison')).toEqual(['delais', 'de', 'livraison']);
  });
  it('formats a pgvector literal', () => expect(toVectorLiteral([0.5, -1])).toBe('[0.5,-1]'));
});

describe('search helpers', () => {
  it('fuses ranked lists, favouring ids found by both', () => {
    const r = fuse([['a', 'b', 'c'], ['b', 'd']]);
    expect(r[0]!.id).toBe('b');
    expect(r.map((x) => x.id).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(Math.max(...r.map((x) => x.score))).toBeLessThanOrEqual(1);
  });
  it('builds an injection-safe OR query', () => {
    expect(toTsQueryText("refund; drop table x -- 'quote' & | !")).toBe('refund | drop | table | quote');
    expect(toTsQueryText('the a an')).toBe('');
  });
  it('slugifies', () => {
    expect(slugify('Délais de Livraison!!')).toBe('delais-de-livraison');
    expect(slugify('!!!')).toBe('article');
  });
});

describe('review workflow', () => {
  it('allows only the documented transitions', () => {
    expect(nextStatus('draft', 'submit')).toBe('in_review');
    expect(nextStatus('in_review', 'approve')).toBe('published');
    expect(nextStatus('in_review', 'reject')).toBe('draft');
    expect(nextStatus('published', 'archive')).toBe('archived');
    expect(nextStatus('archived', 'restore')).toBe('draft');
    expect(nextStatus('draft', 'approve')).toBeNull();
    expect(nextStatus('published', 'submit')).toBeNull();
    expect(nextStatus('archived', 'approve')).toBeNull();
  });
  it('stops authors approving their own work unless forced', () => {
    expect(canApprove('m1', 'm1')).toBe(false);
    expect(canApprove('m1', 'm2')).toBe(true);
    expect(canApprove('m1', 'm1', true)).toBe(true);
    expect(canApprove(null, 'm1')).toBe(true);
  });
});

describe('answer citations', () => {
  it('uses cited numbers, ignores out-of-range ones, falls back to the top source', () => {
    expect(citedSources('Do X [2]. Then Y [1][2].', 3)).toEqual([0, 1]);
    expect(citedSources('See [9].', 3)).toEqual([0]);
    expect(citedSources('No citations', 2)).toEqual([0]);
    expect(citedSources('anything', 0)).toEqual([]);
  });
});

describe('survey tokens', () => {
  it('round-trips and rejects tampering', () => {
    const t = signSurveyToken('secret', { t: 'tenant', i: 'invite' });
    expect(verifySurveyToken('secret', t)).toEqual({ t: 'tenant', i: 'invite' });
    expect(verifySurveyToken('other', t)).toBeNull();
    expect(verifySurveyToken('secret', `${t}x`)).toBeNull();
    const [body, sig] = t.split('.');
    const forged = `${Buffer.from(JSON.stringify({ t: 'other', i: 'invite' })).toString('base64url')}.${sig}`;
    expect(verifySurveyToken('secret', forged)).toBeNull();
    expect(body).toBeTruthy();
    expect(verifySurveyToken('secret', 'garbage')).toBeNull();
    expect(verifySurveyToken('', t)).toBeNull();
  });
});

describe('extractArticleRefs', () => {
  it('reads portal, record and knowledge-page links, and nothing else', () => {
    const id = '01a226a6-7099-7000-aeaf-07fa24e012cb';
    expect(extractArticleRefs(`See https://x.test/portal/acme/help-centre/help/reset-your-pin. Thanks`)).toEqual(['reset-your-pin']);
    expect(extractArticleRefs(`https://x.test/acme/objects/knowledgeArticle/${id} and (https://x.test/acme/knowledge?article=${id})`)).toEqual([id]);
    expect(extractArticleRefs('We wrote an article about help. Visit https://example.com/pricing')).toEqual([]);
    expect(extractArticleRefs('no links, only the word help/abc')).toEqual([]);
  });
});
