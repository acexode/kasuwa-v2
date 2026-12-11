import { Global, Module } from '@nestjs/common';
import { VIEWS_PORT, WORKFLOW_PORT } from '../ai/ports';
import { FILE_RESOLVER } from '../messaging/composer.service';
import { EmailModule } from '../messaging/s6.module';
import { S4Module } from '../common/s4.module';
import { EMAIL_CHANNEL, WHATSAPP_CHANNEL } from '../notifications/notifications.service';
import { ViewsModule } from '../views/views.module';
import { OmnichannelModule } from '../channels/omnichannel.module';
import { LeadsModule } from '../leads/leads.module';
import { InsightsModule } from '../insights/insights.module';
import { TerritoriesModule } from '../territories/territories.module';
import { CommerceModule } from '../catalog/commerce.module';
import { ScriptingModule } from '../scripting/scripting.module';
import { INVOICE_MESSENGER } from '../billing-docs/invoice-messenger';
import { BOOKING_MESSENGER } from '../calendar/booking-messenger';
import { OPTIN_MESSENGER } from '../compliance/optin-messenger';
import { PORT_BINDINGS, PORT_TOKENS } from './port-bindings';
import { AI_PORT, MAILER_PORT, NOTIFICATION_PORT } from '../workflows/run-engine.service';
import { WorkflowsModule } from '../workflows/workflows.module';
import { AgentViewsPort, AgentWorkflowPort, FilesResolver, NotificationEmailChannel, InvoiceMessengerAdapter, BookingMessengerAdapter, OptinMessengerAdapter, NotificationWhatsappChannel, WorkflowAiPort, WorkflowMailerPort, WorkflowNotificationPort } from './ports';
import { WORKSPACE_SMS } from '../security/ports';
import { WorkspaceSmsCodeSender } from '../channels/otp-sms.service';
import { DailySummaryService } from './daily-summary.service';
import { WorkspaceLifecycleService } from './workspace-lifecycle.service';
import { CrossModuleRegistrations } from './registrations';
import { ModuleSchedules } from './schedules';

/**
 * Binds the ports each stream declared to the stream that implements them (see the table in apps/api/README.md).
 * Global, so a stream's own module can keep declaring `@Optional() @Inject(TOKEN)` and receive the real thing.
 * It sits in its own module (rather than in the owners' modules) because the bindings cross module boundaries
 * in both directions, e.g. S4 notifications need S6 mail while S6 needs S4 files.
 */
@Global()
@Module({
  imports: [S4Module, EmailModule, WorkflowsModule, ViewsModule, OmnichannelModule, LeadsModule, InsightsModule, TerritoriesModule, CommerceModule, ScriptingModule],
  providers: [
    WorkflowMailerPort, WorkflowNotificationPort, WorkflowAiPort, NotificationEmailChannel, NotificationWhatsappChannel, FilesResolver, AgentWorkflowPort, AgentViewsPort, InvoiceMessengerAdapter, BookingMessengerAdapter, OptinMessengerAdapter,
    { provide: OPTIN_MESSENGER, useExisting: OptinMessengerAdapter },
    { provide: INVOICE_MESSENGER, useExisting: InvoiceMessengerAdapter },
    { provide: BOOKING_MESSENGER, useExisting: BookingMessengerAdapter },
    { provide: WORKSPACE_SMS, useExisting: WorkspaceSmsCodeSender },
    { provide: MAILER_PORT, useExisting: WorkflowMailerPort },
    { provide: NOTIFICATION_PORT, useExisting: WorkflowNotificationPort },
    { provide: AI_PORT, useExisting: WorkflowAiPort },
    { provide: EMAIL_CHANNEL, useExisting: NotificationEmailChannel },
    { provide: WHATSAPP_CHANNEL, useExisting: NotificationWhatsappChannel },
    { provide: FILE_RESOLVER, useExisting: FilesResolver },
    { provide: WORKFLOW_PORT, useExisting: AgentWorkflowPort },
    { provide: VIEWS_PORT, useExisting: AgentViewsPort },
    CrossModuleRegistrations, ModuleSchedules, DailySummaryService, WorkspaceLifecycleService,
    ...PORT_BINDINGS,
  ],
  exports: [WORKSPACE_SMS, MAILER_PORT, NOTIFICATION_PORT, AI_PORT, EMAIL_CHANNEL, WHATSAPP_CHANNEL, FILE_RESOLVER, WORKFLOW_PORT, VIEWS_PORT, INVOICE_MESSENGER, BOOKING_MESSENGER, OPTIN_MESSENGER, ...PORT_TOKENS],
})
export class WiringModule {}
