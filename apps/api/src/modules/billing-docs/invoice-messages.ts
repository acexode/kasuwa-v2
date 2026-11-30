export type MessageLocale = 'en' | 'fr' | 'pcm';

export const messageLocale = (l: string | null | undefined): MessageLocale => (l?.startsWith('fr') ? 'fr' : l === 'pcm' ? 'pcm' : 'en');
/** WhatsApp has no Pidgin template language, so Pidgin workspaces use the English template. */
export const templateLanguage = (l: MessageLocale): 'en' | 'fr' => (l === 'fr' ? 'fr' : 'en');

export type ReminderCopy = { name: string; number: string; amount: string; dueDate: string; link: string; company: string };

const COPY: Record<MessageLocale, {
  subject: (c: ReminderCopy) => string; reminder: (c: ReminderCopy) => string; sentSubject: (c: ReminderCopy) => string; sent: (c: ReminderCopy) => string;
}> = {
  en: {
    subject: (c) => `Reminder: invoice ${c.number} is due ${c.dueDate}`,
    reminder: (c) => `Hello ${c.name},\n\nA reminder that invoice ${c.number} for ${c.amount} is due on ${c.dueDate}.\n\nView and pay it here: ${c.link}\n\nIf you have already paid, thank you, and please ignore this message.\n${c.company}`,
    sentSubject: (c) => `Invoice ${c.number} from ${c.company}`,
    sent: (c) => `Hello ${c.name},\n\nInvoice ${c.number} for ${c.amount} is ready. It is due on ${c.dueDate}.\n\nView and pay it here: ${c.link}\n\n${c.company}`,
  },
  fr: {
    subject: (c) => `Rappel : la facture ${c.number} est due le ${c.dueDate}`,
    reminder: (c) => `Bonjour ${c.name},\n\nUn rappel : la facture ${c.number} de ${c.amount} est due le ${c.dueDate}.\n\nConsultez-la et payez-la ici : ${c.link}\n\nSi vous avez déjà payé, merci, et veuillez ignorer ce message.\n${c.company}`,
    sentSubject: (c) => `Facture ${c.number} de ${c.company}`,
    sent: (c) => `Bonjour ${c.name},\n\nLa facture ${c.number} de ${c.amount} est prête. Elle est due le ${c.dueDate}.\n\nConsultez-la et payez-la ici : ${c.link}\n\n${c.company}`,
  },
  pcm: {
    subject: (c) => `Reminder: invoice ${c.number} go due ${c.dueDate}`,
    reminder: (c) => `Hello ${c.name},\n\nNa reminder be this: invoice ${c.number} wey be ${c.amount} go due on ${c.dueDate}.\n\nSee am and pay am here: ${c.link}\n\nIf you don pay already, thank you, abeg ignore this message.\n${c.company}`,
    sentSubject: (c) => `Invoice ${c.number} from ${c.company}`,
    sent: (c) => `Hello ${c.name},\n\nInvoice ${c.number} wey be ${c.amount} don ready. E go due on ${c.dueDate}.\n\nSee am and pay am here: ${c.link}\n\n${c.company}`,
  },
};

export const reminderEmail = (l: MessageLocale, c: ReminderCopy) => ({ subject: COPY[l].subject(c), text: COPY[l].reminder(c) });
export const invoiceEmail = (l: MessageLocale, c: ReminderCopy) => ({ subject: COPY[l].sentSubject(c), text: COPY[l].sent(c) });
