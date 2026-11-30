/** How invoice messages reach the customer. Bound in the wiring module to the channel layer (WhatsApp) and the platform mailer (email). */
export const INVOICE_MESSENGER = Symbol('INVOICE_MESSENGER');

export type InvoiceMessageResult = { ok: true; messageId?: string } | { ok: false; error: string };

export type InvoiceMessenger = {
  /** Sends the approved `invoice_reminder` template. Variables are, in order: name, invoice number, amount due, due date, pay link. */
  whatsappTemplate(tenantId: string, m: { personId: string; language: string; variables: string[] }): Promise<InvoiceMessageResult>;
  email(tenantId: string, m: { to: string; subject: string; text: string }): Promise<InvoiceMessageResult>;
};
