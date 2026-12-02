import type { Provider, Type } from '@nestjs/common';
import { DbService } from '../../core/db/db.service';
import { RecordsService } from '../../core/records/records.service';
import { FallbackLeadPort } from '../marketing/lead-fallback';
import * as catalog from '../catalog/ports';
import * as channels from '../channels/ports';
import { ChannelSendService } from '../channels/send.service';
import { WebchatService } from '../channels/webchat.service';
import { PaymentsService } from '../payments/payments.service';
import { ConsentService } from '../consent/consent.service';
import { ScoringService } from '../insights/scoring.service';
import { LeadCaptureService } from '../leads/capture.service';
import { MissedCallService } from '../leads/missed-call.service';
import * as marketing from '../marketing/ports';
import { MAILER, type Mailer } from '../messaging/mailer/mailer';
import * as portal from '../portal/ports';
import { LogPortalMail } from '../portal/ports';
import * as sales from '../sales/ports';
import * as service from '../service/ports';
import { RecordingsService } from '../telephony/recordings.service';
import { ScriptingService } from '../scripting/scripting.service';
import { SurveysService } from '../surveys/surveys.service';
import * as telephony from '../telephony/ports';
import { TerritoryService } from '../territories/territory.service';
import { BusinessHoursService } from '../business-hours/business-hours.service';
import {
  BpoPortalAdapter, ChannelsAnswerBotAdapter, ChannelsConsentAdapter, ChannelsHoursAdapter, ChannelsLeadAdapter, MailerPortalMail, MarketingConsentAdapter, MarketingLeadAdapter,
  MarketingScoringAdapter, MarketingSendAdapter, MissedCallAdapter, PartnerLeadAdapter, PortalPricingAdapter, PortalServiceDeskAdapter, SalesConsentAdapter, SalesScoringAdapter,
  PortalBillingAdapter, PortalChatAdapter, SalesTerritoryAdapter, SalesTicketsAdapter, ServiceSendAdapter, TelephonyConsentAdapter,
} from './port-adapters';

type Token = string | symbol | Type<unknown>;

/**
 * Binds `token` to `make(...deps)`. A dependency that is not available (its module is not loaded) leaves the token
 * unbound, so the consumer's `@Optional()` injection falls back to its safe default instead of failing to boot.
 */
function bind(token: string | symbol, deps: Token[], make: (...d: never[]) => unknown): Provider {
  return {
    provide: token,
    inject: deps.map((t) => ({ token: t, optional: true })),
    useFactory: (...d: unknown[]) => (d.every((x) => x !== undefined && x !== null) ? make(...(d as never[])) : undefined),
  };
}

/** Consumer tokens bound to the real providers (see wiring/README.md for the full table). */
export const PORT_BINDINGS: Provider[] = [
  // CONSENT_PORT (owner W4-9): every consumer declared its own token and shape.
  bind(marketing.CONSENT_PORT, [ConsentService], (c: ConsentService) => new MarketingConsentAdapter(c)),
  bind(channels.CONSENT_PORT, [ConsentService], (c: ConsentService) => new ChannelsConsentAdapter(c)),
  bind(sales.CONSENT_PORT, [ConsentService], (c: ConsentService) => new SalesConsentAdapter(c)),
  bind(telephony.CONSENT_PORT, [ConsentService], (c: ConsentService) => new TelephonyConsentAdapter(c)),
  // CHANNEL_SEND_PORT (owner W4-5; channels and USSD use its token directly).
  bind(marketing.CHANNEL_SEND_PORT, [ChannelSendService], (c: ChannelSendService) => new MarketingSendAdapter(c)),
  bind(service.CHANNEL_SEND_PORT, [ChannelSendService], (c: ChannelSendService) => new ServiceSendAdapter(c)),
  // LEAD_PORT and its missed-call twin (owner W4-1).
  bind(channels.LEAD_PORT, [LeadCaptureService], (l: LeadCaptureService) => new ChannelsLeadAdapter(l)),
  bind(marketing.LEAD_PORT, [LeadCaptureService, DbService, RecordsService], (l: LeadCaptureService, d: DbService, r: RecordsService) => new MarketingLeadAdapter(l, new FallbackLeadPort(d, r))),
  bind(portal.LEAD_PORT, [LeadCaptureService], (l: LeadCaptureService) => new PartnerLeadAdapter(l)),
  bind(telephony.MISSED_CALL_LEAD_PORT, [LeadCaptureService, MissedCallService], (l: LeadCaptureService, m: MissedCallService) => new MissedCallAdapter(l, m)),
  // BUSINESS_HOURS_PORT, ANSWER_BOT_PORT, SERVICE_PORTAL_PORT (owner W4-3).
  bind(channels.BUSINESS_HOURS_PORT, [BusinessHoursService], (h: BusinessHoursService) => new ChannelsHoursAdapter(h)),
  bind(channels.ANSWER_BOT_PORT, [service.ANSWER_BOT_PORT], (b: service.AnswerBotPort) => new ChannelsAnswerBotAdapter(b)),
  bind(portal.SERVICE_PORTAL_PORT, [DbService, service.SERVICE_PORTAL_PORT, SurveysService], (d: DbService, p: service.ServicePortalPort, s: SurveysService) => new PortalServiceDeskAdapter(d, p, s)),
  bind(sales.SALES_TICKETS_PORT, [DbService], (d: DbService) => new SalesTicketsAdapter(d)),
  // PRICING_PORT (owner W4-2), SCORING_PORT and TERRITORY_PORT (owner W4-7).
  bind(portal.PRICING_PORT, [DbService, catalog.PRICING_PORT], (d: DbService, p: catalog.PricingPort) => new PortalPricingAdapter(d, p)),
  bind(marketing.SCORING_PORT, [ScoringService], (s: ScoringService) => new MarketingScoringAdapter(s)),
  bind(sales.SCORING_PORT, [ScoringService], (s: ScoringService) => new SalesScoringAdapter(s)),
  bind(sales.TERRITORY_PORT, [TerritoryService], (t: TerritoryService) => new SalesTerritoryAdapter(t)),
  // BPO_PORTAL_PORT: the sections Kasuwa's own telephony, QA and ticket data can answer.
  {
    provide: portal.BPO_PORTAL_PORT,
    inject: [DbService, { token: ScriptingService, optional: true }, { token: RecordingsService, optional: true }],
    useFactory: (d: DbService, s?: ScriptingService, r?: RecordingsService) => new BpoPortalAdapter(d, s, r),
  },
  bind(portal.PORTAL_BILLING_PORT, [catalog.PRICING_PORT, PaymentsService], (p: catalog.PricingPort, pay: PaymentsService) => new PortalBillingAdapter(p, pay)),
  bind(portal.PORTAL_CHAT_PORT, [WebchatService], (w: WebchatService) => new PortalChatAdapter(w)),
  // PORTAL_MAIL_PORT: the platform mailer, or the log driver when no mailer is loaded.
  { provide: portal.PORTAL_MAIL_PORT, inject: [{ token: MAILER, optional: true }], useFactory: (m?: Mailer) => (m ? new MailerPortalMail(m) : new LogPortalMail()) },
];

export const PORT_TOKENS: (string | symbol)[] = PORT_BINDINGS.map((p) => (p as { provide: string | symbol }).provide);
