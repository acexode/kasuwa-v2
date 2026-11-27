import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { DbService } from '../../src/core/db/db.service';
import { addMember, addProgramme, api, signup, type TestTenant } from '../helpers/app';

type Client = ReturnType<typeof api>;

export type IsolationFixture = {
  t1: TestTenant;
  t2: TestTenant;
  /** Second programme of each tenant. */
  t1p2: string;
  t2p2: string;
  /** T1 admin (all programmes), T2 admin, and T1 Member who only belongs to P2. */
  clients: { t1Admin: Client; t2Admin: Client; t1P2Member: Client };
  tokens: { t2Admin: string; t1P2Member: string };
  /** Victim data: tenant T1, programme P1. */
  victim: { companyId: string; personId: string; opportunityId: string; noteId: string; customId: string; objectId: string; fieldId: string;
    /** W4-6 contact centre */ callId: string; treeId: string; scriptId: string; scorecardId: string; evaluationId: string; wallboardId: string;
    /** W4-8 portals */ portalId: string; partnerId: string; dealId: string; topicId: string; installId: string;
    /** W4-4 marketing objects */ segmentId: string; journeyId: string; formId: string; sequenceId: string; eventId: string };
  /** Every victim record/metadata id, to detect leaks in list responses. */
  victimIds: string[];
};

export async function buildFixture(app: NestExpressApplication): Promise<IsolationFixture> {
  const t1 = await signup(app, 'Isolation One');
  const t2 = await signup(app, 'Isolation Two');
  const t1p2 = await addProgramme(app, t1.tenantId, 'T1 P2');
  const t2p2 = await addProgramme(app, t2.tenantId, 'T2 P2');
  const p2Member = await addMember(app, t1, { role: 'Member', programmeIds: [t1p2] });

  const a1 = api(app, t1.token, t1.slug);
  const a2 = api(app, t2.token, t2.slug);

  // Same-shaped data in every (tenant, programme) so a leak anywhere would show up.
  const obj = await a1.post('/metadata/objects', { apiName: 'isoThing', labelSingular: 'Iso thing', labelPlural: 'Iso things' });
  const obj2 = await a2.post('/metadata/objects', { apiName: 'isoThing', labelSingular: 'Iso thing', labelPlural: 'Iso things' });
  if (obj.status !== 201 || obj2.status !== 201) throw new Error('fixture: custom object creation failed');
  const fieldId = obj.body.data.fields.find((f: { apiName: string }) => f.apiName === 'name').id as string;

  const seed = async (c: Client, programmeId: string, label: string) => {
    const company = await c.post('/records/company', { name: `${label} company`, programmeId });
    const person = await c.post('/records/person', { name: { firstName: 'Victim', lastName: label }, companyId: company.body.data.id, programmeId });
    const opp = await c.post('/records/opportunity', { name: `${label} opp`, programmeId });
    const note = await c.post('/records/note', { title: `${label} note`, programmeId });
    await c.post('/records/noteTarget', { noteId: note.body.data.id, targetObject: 'person', targetId: person.body.data.id, programmeId });
    const custom = await c.post('/records/isoThing', { name: `${label} thing`, programmeId });
    const segment = await c.post('/records/segment', { name: `${label} segment`, objectType: 'person', rules: { filter: {} }, programmeId });
    const journey = await c.post('/records/journey', { name: `${label} journey`, programmeId });
    const form = await c.post('/records/marketingForm', { name: `${label} form`, slug: `form-${label.toLowerCase()}`, programmeId });
    const sequence = await c.post('/records/sequence', { name: `${label} sequence`, programmeId });
    const event = await c.post('/records/marketingEvent', { name: `${label} event`, programmeId });
    for (const r of [company, person, opp, note, custom, segment, journey, form, sequence, event]) if (r.status !== 201) throw new Error(`fixture seed failed: ${JSON.stringify(r.body)}`);
    return { companyId: company.body.data.id, personId: person.body.data.id, opportunityId: opp.body.data.id, noteId: note.body.data.id, customId: custom.body.data.id, segmentId: segment.body.data.id, journeyId: journey.body.data.id, formId: form.body.data.id, sequenceId: sequence.body.data.id, eventId: event.body.data.id };
  };
  const v = await seed(a1, t1.programmeId, 'T1P1');
  const others = [await seed(a1, t1p2, 'T1P2'), await seed(a2, t2.programmeId, 'T2P1'), await seed(a2, t2p2, 'T2P2')];
  void others;

  // W4-6 contact-centre victim data (tenant T1, programme P1).
  const call = await a1.post('/records/call', { direction: 'INBOUND', status: 'ENDED', fromNumber: '+2348031110000', personId: v.personId, programmeId: t1.programmeId });
  const tree = await a1.post('/dispositions/trees', { name: 'Victim tree', programmeId: t1.programmeId });
  const script = await a1.post('/scripts', { name: 'Victim script', programmeId: t1.programmeId });
  const card = await a1.post('/qa/scorecards', { name: 'Victim card', programmeId: t1.programmeId, sections: [{ id: 's1', title: 'S', questions: [{ id: 'q1', text: 'Greeted?' }] }] });
  const board = await a1.post('/wallboards', { name: 'Victim board', programmeId: t1.programmeId });
  for (const r of [call, tree, script, card, board]) if (r.status !== 201) throw new Error(`fixture W4-6 seed failed: ${r.status} ${JSON.stringify(r.body)}`);
  const evaluation = await a1.post('/qa/evaluations', { callId: call.body.data.id, scorecardId: card.body.data.id });
  if (evaluation.status !== 201) throw new Error(`fixture W4-6 evaluation failed: ${JSON.stringify(evaluation.body)}`);
  const cc = { callId: call.body.data.id as string, treeId: tree.body.data.id as string, scriptId: script.body.data.id as string, scorecardId: card.body.data.id as string, evaluationId: evaluation.body.data.id as string, wallboardId: board.body.data.id as string };
  // W4-8: portals, partners, community and chat integrations
  await app.get(DbService).ownerDb.execute(sql`delete from chatops_team_route where external_team_id = 'T-VICTIM'`);
  const portal = await a1.post('/portals', { kind: 'partner', name: 'Victim portal', slug: 'victim-portal' });
  const partner = await a1.post('/records/partner', { name: 'Victim partner' });
  const deal = await a1.post('/records/dealRegistration', { name: 'Victim deal', partnerId: partner.body.data.id, customerName: 'Victim customer' });
  const cat = await a1.post('/records/communityCategory', { name: 'Victim category' });
  const topic = await a1.post('/records/communityTopic', { title: 'Victim topic', categoryId: cat.body.data.id });
  const install = await a1.post('/chatops/installs', { provider: 'log', externalTeamId: 'T-VICTIM', secrets: { signingSecret: 'victim-secret-1' } });
  for (const r of [portal, partner, deal, cat, topic, install]) if (r.status !== 201) throw new Error('fixture W4-8 seed failed: ' + JSON.stringify(r.body));
  const w48 = { portalId: portal.body.data.id as string, partnerId: partner.body.data.id as string, dealId: deal.body.data.id as string, topicId: topic.body.data.id as string, installId: install.body.data.id as string };

  const victim = { ...v, objectId: obj.body.data.id as string, fieldId, ...cc, ...w48 };
  const victimIds = [...Object.values(v), victim.objectId, fieldId, ...Object.values(cc), ...Object.values(w48), cat.body.data.id as string];
  return {
    t1, t2, t1p2, t2p2,
    clients: { t1Admin: a1, t2Admin: a2, t1P2Member: api(app, p2Member.token, t1.slug) },
    tokens: { t2Admin: t2.token, t1P2Member: p2Member.token },
    victim, victimIds,
  };
}
