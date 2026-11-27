import { Injectable } from '@nestjs/common';
import type { RequestContext } from '../../../core/request-context/request-context';
import { AccountsService, type AccountRow } from '../../connected-accounts/accounts.service';
import type { MailDriver } from './driver';
import { GmailDriver } from './gmail.driver';
import { GraphDriver } from './graph.driver';
import type { FetchFn } from './http';
import { ImapDriver } from './imap.driver';

/** Builds the provider driver for a stored account. Tests replace this to inject fixtures. */
@Injectable()
export class DriverFactory {
  fetchFn?: FetchFn;

  constructor(private readonly accounts: AccountsService) {}

  mail(ctx: RequestContext, account: AccountRow): MailDriver {
    const token = () => this.accounts.accessToken(ctx, account);
    switch (account.provider) {
      case 'google':
        return new GmailDriver(token, this.fetchFn);
      case 'microsoft':
        return new GraphDriver(token, this.fetchFn);
      case 'imap_smtp_caldav':
        return new ImapDriver(this.accounts.imapParams(account));
    }
  }
}
