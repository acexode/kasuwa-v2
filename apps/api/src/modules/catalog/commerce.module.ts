import { Module } from '@nestjs/common';
import { BillingController } from '../billing-docs/billing.controller';
import { BillingService } from '../billing-docs/billing.service';
import { DocPagesService } from '../billing-docs/doc-pages.service';
import { CommerceDocsService } from '../billing-docs/commerce-docs.service';
import { EINVOICE_PROVIDERS, LogEInvoiceProvider, NrsMbsProvider } from '../billing-docs/einvoice';
import { InvoiceRemindersService } from '../billing-docs/invoice-reminders.service';
import { PublicInvoicesController } from '../billing-docs/public-invoices.controller';
import { PublicInvoicesService } from '../billing-docs/public-invoices.service';
import { PaymentWebhookController, PaymentsController } from '../payments/payments.controller';
import { PaymentsService } from '../payments/payments.service';
import { ReconciliationService } from '../payments/reconciliation.service';
import { SettlementService } from '../payments/settlement.service';
import { MatchingRulesService } from '../payments/matching-rules';
import { FlutterwaveProvider, LogPaymentProvider, PAYMENT_HTTP, PAYMENT_PROVIDERS, PaystackProvider, fetchHttpClient } from '../payments/provider';
import { S4Module } from '../common/s4.module';
import { DocumentsModule } from '../documents/documents.module';
import { BuiltInDocumentRenderer, DOCUMENT_PORT, DocumentsBackedRenderer } from '../quotes/document-port';
import { PublicQuotesController, QuotesController } from '../quotes/quotes.controller';
import { QuotesService } from '../quotes/quotes.service';
import { DataModelModule } from '../metadata-advanced/data-model.module';
import { WorkflowsModule } from '../workflows/workflows.module';
import { CatalogController } from './catalog.controller';
import { CatalogHooksService } from './catalog-hooks.service';
import { CommerceSettingsService } from './commerce-settings.service';
import { CommerceWiringService } from './commerce-wiring.service';
import './objects';
import { OpportunityLinesService } from './opportunity-lines.service';
import { PRICING_PORT } from './ports';
import { PricingPortService } from './pricing-port.service';
import { PricingService } from './pricing.service';

/**
 * W4-2: products, price books, quotes (with approval-gated discounts), orders, invoices, payments, subscriptions, e-invoicing.
 * One Nest module for the four folders (catalog, quotes, billing-docs, payments) because they share the line/total pipeline.
 *
 * Ports: provides PRICING_PORT; DOCUMENT_PORT renders through the W4-10 document service (DocumentsBackedRenderer), with the
 * built-in renderer as the fallback. Enabling `rawBody` on the Nest app would let webhook signatures verify against the exact bytes.
 */
@Module({
  imports: [DataModelModule, WorkflowsModule, DocumentsModule, S4Module],
  controllers: [CatalogController, QuotesController, PublicQuotesController, PublicInvoicesController, BillingController, PaymentsController, PaymentWebhookController],
  providers: [
    CommerceSettingsService, PricingService, PricingPortService, CatalogHooksService, OpportunityLinesService, CommerceDocsService, DocPagesService, InvoiceRemindersService, PublicInvoicesService, QuotesService, BillingService, PaymentsService, ReconciliationService, SettlementService, MatchingRulesService, CommerceWiringService,
    { provide: PRICING_PORT, useExisting: PricingPortService },
    BuiltInDocumentRenderer,
    { provide: DOCUMENT_PORT, useClass: DocumentsBackedRenderer },
    { provide: PAYMENT_PROVIDERS, useFactory: () => [new PaystackProvider(), new FlutterwaveProvider(), new LogPaymentProvider()] },
    { provide: PAYMENT_HTTP, useValue: fetchHttpClient },
    { provide: EINVOICE_PROVIDERS, useFactory: () => [new LogEInvoiceProvider(), new NrsMbsProvider()] },
  ],
  exports: [PRICING_PORT, DOCUMENT_PORT, PricingService, QuotesService, BillingService, PaymentsService],
})
export class CommerceModule {}
