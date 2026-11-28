/** The widget runs on customers' sites, outside the app's i18n, so it carries its own tiny catalogue (en, fr, pcm). */
export type Strings = {
  send: string; placeholder: string; name: string; email: string; phone: string; start: string; offlineTitle: string; offlineSend: string; offlineThanks: string; attach: string; typing: string; close: string; open: string; fileTooBig: string; fileType: string; error: string; message: string; online: string; poweredBy: string; you: string; assistant: string;
};

const en: Strings = { send: 'Send', placeholder: 'Type a message', name: 'Your name', email: 'Your email', phone: 'Phone number', start: 'Start chat', offlineTitle: 'We are away', offlineSend: 'Send message', offlineThanks: 'Thanks! We will reply by email.', attach: 'Attach a file', typing: 'Agent is typing…', close: 'Close chat', open: 'Chat with us', fileTooBig: 'That file is over 5 MB.', fileType: 'That file type is not allowed.', error: 'Something went wrong. Please try again.', message: 'Your message', online: 'We are online', poweredBy: 'Powered by Kasuwa', you: 'You', assistant: 'Assistant' };
const fr: Strings = { send: 'Envoyer', placeholder: 'Écrivez un message', name: 'Votre nom', email: 'Votre e-mail', phone: 'Téléphone', start: 'Démarrer le chat', offlineTitle: 'Nous sommes absents', offlineSend: 'Envoyer le message', offlineThanks: 'Merci ! Nous vous répondrons par e-mail.', attach: 'Joindre un fichier', typing: 'Un conseiller écrit…', close: 'Fermer le chat', open: 'Discutez avec nous', fileTooBig: 'Ce fichier dépasse 5 Mo.', fileType: "Ce type de fichier n'est pas autorisé.", error: "Une erreur s'est produite. Réessayez.", message: 'Votre message', online: 'Nous sommes en ligne', poweredBy: 'Propulsé par Kasuwa', you: 'Vous', assistant: 'Assistant' };
const pcm: Strings = { send: 'Send am', placeholder: 'Write your message', name: 'Your name', email: 'Your email', phone: 'Phone number', start: 'Start to chat', offlineTitle: 'We no dey around', offlineSend: 'Send message', offlineThanks: 'Thank you! We go reply you for email.', attach: 'Attach file', typing: 'Agent dey type…', close: 'Close chat', open: 'Chat with us', fileTooBig: 'Dis file pass 5 MB.', fileType: 'We no dey accept dis kind file.', error: 'Wahala dey. Abeg try again.', message: 'Your message', online: 'We dey online', poweredBy: 'Powered by Kasuwa', you: 'You', assistant: 'Assistant' };

export const CATALOGUES: Record<string, Strings> = { en, fr, pcm };

export function pickLocale(requested: string | undefined, navigatorLang: string | undefined): Strings {
  const raw = (requested ?? navigatorLang ?? 'en').toLowerCase();
  const key = raw.startsWith('pcm') || raw === 'en-ng-pcm' ? 'pcm' : raw.slice(0, 2);
  return CATALOGUES[key] ?? en;
}
