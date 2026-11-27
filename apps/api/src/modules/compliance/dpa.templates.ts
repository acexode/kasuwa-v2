/**
 * Data Processing Agreement templates (one per regime) and DPIA question sets. Templates are versioned: a generated
 * agreement stores the version it was built from and a hash of the rendered text, so acceptance is provable.
 * Starting points for counsel to review, not legal advice.
 */

export type DpaTemplate = { id: 'NDPA' | 'POPIA' | 'KENYA_DPA'; version: string; title: string; law: string; body: string };

const COMMON = `1. Roles. {{controller}} (the Controller) appoints {{processor}} (the Processor) to process personal data only on the Controller's documented instructions and only to provide the agreed services.
2. Confidentiality. The Processor ensures that every person authorised to process the data is bound by a duty of confidentiality.
3. Security. The Processor applies appropriate technical and organisational measures, including encryption in transit and at rest, access control, logging and regular testing, proportionate to the risk.
4. Sub-processors. The Processor may engage sub-processors listed in its register only with the Controller's prior general authorisation, flows the same obligations down to them, and remains liable for them. It informs the Controller of changes in time to object.
5. Data-subject rights. The Processor assists the Controller, by appropriate measures, to answer access, rectification, erasure, objection and portability requests within the statutory time limits.
6. Breach notification. The Processor notifies the Controller without undue delay, and in any case within 48 hours, after becoming aware of a personal-data breach, with the information the Controller needs to notify the regulator and data subjects.
7. Cross-border transfers. Personal data is transferred outside the country of origin only under a lawful mechanism recorded in the Controller's transfer register.
8. Audit. The Processor makes available the information needed to show compliance and allows audits by the Controller or its appointed auditor on reasonable notice.
9. Return and deletion. On termination the Processor, at the Controller's choice, returns or securely deletes all personal data and certifies the deletion, unless law requires retention (a legal hold counts as such a requirement while it lasts).
10. Term. This agreement lasts as long as the Processor processes personal data for the Controller. Dated {{date}}.`;

export const DPA_TEMPLATES: DpaTemplate[] = [
  {
    id: 'NDPA', version: '2026.1', title: 'Data Processing Agreement (Nigeria)', law: 'Nigeria Data Protection Act 2023 and the NDPC General Application and Implementation Directive',
    body: `This agreement is made under the Nigeria Data Protection Act 2023 (NDPA) and the General Application and Implementation Directive (GAID) issued by the Nigeria Data Protection Commission.\n\n${COMMON}\n11. Regulator. Each party cooperates with the Nigeria Data Protection Commission and keeps the records the NDPA and GAID require, including data-protection impact assessments for high-risk processing.`,
  },
  {
    id: 'POPIA', version: '2026.1', title: 'Operator Agreement (South Africa)', law: 'Protection of Personal Information Act 4 of 2013',
    body: `This agreement is made under the Protection of Personal Information Act 4 of 2013 (POPIA). The Processor is an "operator" and the Controller the "responsible party".\n\n${COMMON}\n11. Operator duties. The Processor treats personal data as confidential, does not disclose it except as required by law, and notifies the responsible party immediately where there are reasonable grounds to believe that personal information has been accessed or acquired by an unauthorised person.\n12. Direct marketing. Electronic direct marketing is sent only to data subjects who have consented, or customers who were given an opportunity to object, in line with POPIA's direct-marketing rules.`,
  },
  {
    id: 'KENYA_DPA', version: '2026.1', title: 'Data Processing Agreement (Kenya)', law: 'Kenya Data Protection Act, 2019',
    body: `This agreement is made under the Data Protection Act, 2019 of Kenya and its regulations. The Controller is the "data controller" and the Processor the "data processor".\n\n${COMMON}\n11. Registration. Each party confirms that it is registered with the Office of the Data Protection Commissioner where registration is required, and keeps that registration current.\n12. Localisation. Where the Act or regulations require processing for a stated purpose to take place in Kenya, the Processor keeps a serving copy of that data in Kenya.`,
  },
];

export const dpaTemplate = (id: string): DpaTemplate | undefined => DPA_TEMPLATES.find((t) => t.id === id);

export function renderDpa(t: DpaTemplate, vars: { controller: string; processor: string; date?: string }): string {
  const date = vars.date ?? new Date().toISOString().slice(0, 10);
  return `${t.title}\n${'='.repeat(t.title.length)}\n\n${t.body}`
    .replaceAll('{{controller}}', vars.controller)
    .replaceAll('{{processor}}', vars.processor)
    .replaceAll('{{date}}', date);
}

export type DpiaQuestion = { id: string; text: string; /** An answer of "yes" to a high-risk question raises the overall risk. */ highRisk?: boolean };
export type DpiaTemplate = { id: string; title: string; questions: DpiaQuestion[] };

const BASE_Q: DpiaQuestion[] = [
  { id: 'purpose', text: 'What is the purpose of the processing, and what is the lawful basis?' },
  { id: 'data', text: 'Which categories of personal data are processed, and for how many data subjects?' },
  { id: 'sensitive', text: 'Does it include sensitive personal data (health, biometrics, religion, children)?', highRisk: true },
  { id: 'necessity', text: 'Is the processing necessary and proportionate to the purpose? Could less data do?' },
  { id: 'retention', text: 'What is the retention period, and how is data deleted?' },
  { id: 'recipients', text: 'Who receives the data (including sub-processors)?' },
  { id: 'security', text: 'Which security measures protect the data (encryption, access control, logging)?' },
  { id: 'rights', text: 'How will data subjects exercise their rights?' },
];

export const DPIA_TEMPLATES: DpiaTemplate[] = [
  { id: 'GENERAL', title: 'General DPIA', questions: BASE_Q },
  {
    id: 'MARKETING_PROFILING', title: 'Marketing and profiling DPIA',
    questions: [...BASE_Q, { id: 'profiling', text: 'Does it profile individuals or make automated decisions with significant effect?', highRisk: true }, { id: 'optin', text: 'How is opt-in consent captured and withdrawn?' }],
  },
  {
    id: 'CROSS_BORDER', title: 'Cross-border transfer DPIA',
    questions: [...BASE_Q, { id: 'destination', text: 'To which countries is data transferred and what protections exist there?' }, { id: 'mechanism', text: 'Which transfer mechanism applies (adequacy, contract clauses, consent)?' }],
  },
];

export function dpiaRisk(template: DpiaTemplate, answers: Record<string, unknown>): 'LOW' | 'MEDIUM' | 'HIGH' {
  const high = template.questions.filter((q) => q.highRisk && String(answers[q.id] ?? '').trim().toLowerCase().startsWith('yes')).length;
  const unanswered = template.questions.filter((q) => !String(answers[q.id] ?? '').trim()).length;
  if (high >= 2) return 'HIGH';
  if (high === 1 || unanswered > template.questions.length / 2) return 'MEDIUM';
  return 'LOW';
}
