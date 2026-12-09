// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../w24c/fixture-data';

/** GET /marketing/scoring/people/:personId (the `ai` half is left out: the AI summary card already shows it). */
export type PersonScore = { rule: { score: number; grade: string | null; breakdown: { rule: string; kind: string; points: number; detail?: string }[]; computedAt: string } | null };
/** GET /marketing/attribution/people/:id/touches rows, oldest first. */
export type PersonTouch = { id: string; source: string | null; medium: string | null; campaign: string | null; term: string | null; content: string | null; channel: string; refType: string | null; refId: string | null; touchedAt: string };
export type ContactMarketing = { score: PersonScore; touches: PersonTouch[] };

const at = (d: number, h: number) => new Date(Date.UTC(2026, 11, 9 - d, h, 5)).toISOString();

export const contactMarketingFixture = (v: FixtureVariant): ContactMarketing => v === 'empty'
  ? { score: { rule: null }, touches: [] }
  : {
      score: {
        rule: {
          score: 74, grade: 'B', computedAt: at(0, 6),
          breakdown: [
            { rule: 'Opened 3 or more emails', kind: 'engagement', points: 24 },
            { rule: 'Replied on WhatsApp', kind: 'engagement', points: 30 },
            { rule: 'Company has 50+ staff', kind: 'demographic', points: 20 },
          ],
        },
      },
      touches: [
        { id: 'tc-1', source: 'whatsapp', medium: 'broadcast', campaign: 'Harmattan restock offer', term: null, content: null, channel: 'whatsapp', refType: 'broadcast', refId: 'b-1', touchedAt: at(2, 10) },
        { id: 'tc-2', source: 'newsletter', medium: 'email', campaign: 'November price list', term: null, content: null, channel: 'email', refType: 'broadcast', refId: 'b-2', touchedAt: at(14, 9) },
        { id: 'tc-3', source: 'google', medium: 'cpc', campaign: 'Wholesale rice Kano', term: 'bulk rice supplier', content: null, channel: 'web', refType: null, refId: null, touchedAt: at(33, 15) },
      ],
    };
