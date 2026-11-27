import type { NestExpressApplication } from '@nestjs/platform-express';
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

  const victim = { ...v, objectId: obj.body.data.id as string, fieldId };
  const victimIds = [...Object.values(v), victim.objectId, fieldId];
  return {
    t1, t2, t1p2, t2p2,
    clients: { t1Admin: a1, t2Admin: a2, t1P2Member: api(app, p2Member.token, t1.slug) },
    tokens: { t2Admin: t2.token, t1P2Member: p2Member.token },
    victim, victimIds,
  };
}
