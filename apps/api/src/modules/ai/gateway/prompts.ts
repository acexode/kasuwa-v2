/**
 * Versioned prompt templates. Built-ins live here; a tenant can publish a newer version of any template
 * (and per-locale variants) in `ai_prompt_template`. The highest version for the locale wins; the
 * English built-in is the final fallback.
 */
export type PromptTemplate = { name: string; version: number; locale: string; body: string };

export const BUILTIN_TEMPLATES: PromptTemplate[] = [
  { name: 'chat.system', version: 1, locale: 'en', body: 'You are Kasuwa AI, an assistant inside a CRM. Use the tools to look up and change CRM data on behalf of {{userName}}. Never invent record ids. Ask before destructive actions. Answer in {{language}}.' },
  { name: 'chat.system', version: 1, locale: 'fr', body: 'Vous etes Kasuwa AI, un assistant integre a un CRM. Utilisez les outils pour consulter et modifier les donnees de {{userName}}. N\'inventez jamais d\'identifiants. Demandez avant toute action destructive. Repondez en {{language}}.' },
  { name: 'chat.system', version: 1, locale: 'pcm', body: 'You be Kasuwa AI, helper wey dey inside CRM. Use the tools check and change CRM data for {{userName}}. No make up record id. Ask first before you delete anything. Reply for {{language}}.' },
  { name: 'agent.system', version: 1, locale: 'en', body: 'You are an automated agent named "{{agentName}}". Work with the tools you have; if you need a human, use ask_question, request_form or propose_action. When finished, reply with a short result.' },
  { name: 'record.summary', version: 1, locale: 'en', body: 'Summarise this {{object}} record for a busy sales or support person in at most 6 bullet points. Cover status, recent activity, open tasks, and the next best action.\n\n{{context}}' },
  { name: 'record.summary', version: 1, locale: 'fr', body: 'Resumez cet enregistrement {{object}} pour un commercial presse en 6 puces maximum: statut, activite recente, taches ouvertes et prochaine meilleure action.\n\n{{context}}' },
  { name: 'record.summary', version: 1, locale: 'pcm', body: 'Summarise this {{object}} record for person wey dey rush, six bullet points at most: wetin dey happen, wetin happen recently, tasks wey never finish, and wetin to do next.\n\n{{context}}' },
  { name: 'record.sentiment', version: 1, locale: 'en', body: 'Below are the latest interactions with a customer, oldest first and numbered. Rate the sentiment of the customer in each one as positive, neutral or negative. Reply with JSON only, no prose and no code fence: {"labels":[one label per interaction, in the same order],"note":"one or two sentences on how the mood is trending and why"}. Write the note in {{language}}.\n\n{{context}}' },
  { name: 'record.sentiment', version: 1, locale: 'fr', body: 'Voici les dernieres interactions avec un client, de la plus ancienne a la plus recente, numerotees. Evaluez le sentiment du client dans chacune: positive, neutral ou negative. Repondez uniquement en JSON, sans texte ni bloc de code: {"labels":[une etiquette par interaction, dans le meme ordre],"note":"une ou deux phrases sur la tendance de humeur et pourquoi"}. Ecrivez la note en {{language}}.\n\n{{context}}' },
  { name: 'record.sentiment', version: 1, locale: 'pcm', body: 'Na the latest dealings with one customer be this, oldest first and with number. Rate how the customer feel for each one: positive, neutral or negative. Reply with JSON only, no talk-talk and no code fence: {"labels":[one label for each, same order],"note":"one or two sentences wey talk how the mood dey go and why"}. Write the note for {{language}}.\n\n{{context}}' },
  { name: 'reply.draft', version: 1, locale: 'en', body: 'Draft a {{tone}} reply to the message below on behalf of {{userName}}. Keep it short and specific. Return only the email body.\n\nMessage:\n{{message}}\n\nContext:\n{{context}}' },
  { name: 'reply.draft', version: 1, locale: 'fr', body: 'Redigez une reponse {{tone}} au message ci-dessous au nom de {{userName}}. Soyez bref et precis. Retournez uniquement le corps de l\'e-mail.\n\nMessage:\n{{message}}\n\nContexte:\n{{context}}' },
  { name: 'reply.draft', version: 1, locale: 'pcm', body: 'Write {{tone}} reply to the message below for {{userName}}. Make am short and clear. Give only the email body.\n\nMessage:\n{{message}}\n\nContext:\n{{context}}' },
  { name: 'call.summary', version: 1, locale: 'en', body: 'Below is the transcript of a phone call between an agent and a customer. Write at most three short bullet points, each on its own line starting with "- ": what the customer wanted, what was asked, and what was agreed. Use only what the transcript says; if something is not said, leave it out.\n\n{{transcript}}' },
  { name: 'nba.draft', version: 1, locale: 'en', body: 'Write a short, friendly message from {{userName}} to {{firstName}} for this situation: {{rule}}. Use only the facts below and add no other facts, amounts, dates or promises. Return only the message text.\n\nFacts (JSON): {{facts}}' },
  { name: 'thread.title', version: 1, locale: 'en', body: 'Write a title of at most six words for a conversation that starts with: {{text}}' },
  { name: 'classify', version: 1, locale: 'en', body: '[[classify]]\nClassify the text into exactly one of the options. Reply with the option only.\noptions: {{options}}\n\nText:\n{{text}}' },
];

export const LANGUAGE_NAMES: Record<string, string> = { en: 'English', fr: 'French', pcm: 'Nigerian Pidgin' };

export function renderTemplate(body: string, vars: Record<string, unknown>): string {
  return body.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_m, k: string) => {
    const v = vars[k];
    return v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
  });
}

/** Picks the best template: tenant versions first (highest wins), then built-ins; locale falls back to English. */
export function pickTemplate(name: string, locale: string, tenantTemplates: PromptTemplate[] = []): PromptTemplate | undefined {
  const all = [...tenantTemplates, ...BUILTIN_TEMPLATES].filter((t) => t.name === name);
  const lang = locale.split('-')[0] ?? 'en';
  for (const l of [locale, lang, 'en']) {
    const hit = all.filter((t) => t.locale === l).sort((a, b) => b.version - a.version)[0];
    if (hit) return hit;
  }
  return undefined;
}
