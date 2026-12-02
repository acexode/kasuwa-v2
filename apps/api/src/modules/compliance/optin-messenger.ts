/** How an opt-in request reaches a contact. Bound in the wiring module to the mailer and the channel layer; unbound means "not configured". */
export const OPTIN_MESSENGER = Symbol('OPTIN_MESSENGER');

export type OptinSendResult = { ok: true } | { ok: false; error: string };

export type OptinMessenger = {
  send(tenantId: string, m: { channel: 'EMAIL' | 'SMS' | 'WHATSAPP'; to: string; firstName: string; business: string; link: string }): Promise<OptinSendResult>;
};
