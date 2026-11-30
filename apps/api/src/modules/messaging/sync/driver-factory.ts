import { Inject, Injectable, Optional } from '@nestjs/common';
import type { RequestContext } from '../../../core/request-context/request-context';
import { AccountsService, type AccountRow } from '../../connected-accounts/accounts.service';
import type { MailDriver } from './driver';
import { GmailDriver } from './gmail.driver';
import { GraphDriver } from './graph.driver';
import type { FetchFn } from './http';
import { ImapDriver } from './imap.driver';
import { InboundDriver } from './inbound.driver';
import { MAILER, type Mailer } from '../mailer/mailer';

/** Builds the provider driver for a stored account. Tests replace this to inject fixtures. */
@Injectable()
export class DriverFactory {
  fetchFn?: FetchFn;
  /** Used by shared inboxes, which have no mailbox of their own, to send replies. */
  mailer?: Mailer;

  constructor(private readonly accounts: AccountsService, @Optional() @Inject(MAILER) mailer?: Mailer) {
    this.mailer = mailer;
  }

  mail(ctx: RequestContext, account: AccountRow): MailDriver {
    const token = () => this.accounts.accessToken(ctx, account);
    switch (account.provider) {
      case 'google':
        return new GmailDriver(token, this.fetchFn);
      case 'microsoft':
        return new GraphDriver(token, this.fetchFn);
      case 'inbound':
        return new InboundDriver(() => {
          if (!this.mailer) throw new Error('No Mailer is configured for shared inbox replies');
          return this.mailer;
        });
      case 'imap_smtp_caldav':
        return new ImapDriver(this.accounts.imapParams(account));
    }
  }
}
