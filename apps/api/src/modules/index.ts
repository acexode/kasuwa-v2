import type { Type } from '@nestjs/common';
import { AiModule } from './ai/ai.module';
import { AppsModule } from './apps';
import { AuditModule } from './audit/audit.module';
import { ComplianceModule } from './compliance/compliance.module';
import { CommerceModule } from './catalog/commerce.module';
import { S4Module } from './common/s4.module';
import { DocumentsModule } from './documents/documents.module';
import { DashboardsModule } from './dashboards/dashboards.module';
import { LeadsModule } from './leads/leads.module';
import { ImportExportModule } from './import-export/import-export.module';
import { ServiceDeskModule } from './service/service.module';
import { McpModule } from './mcp/mcp.module';
import { DataModelModule } from './metadata-advanced/data-model.module';
import { SalesModule } from './sales/sales.module';
import { SecurityModule } from './security/security.module';
import { UsageModule } from './usage/usage.module';
import { SubscriptionModule } from './subscription/subscription.module';
import { WorkspaceAdminModule } from './workspace-admin/workspace-admin.module';
import { ViewsModule } from './views/views.module';
import { ContactCentreModule } from './telephony/contact-centre.module';
import { EmailModule } from './messaging/s6.module';
import { WorkflowsModule } from './workflows/workflows.module';
import { ForecastingModule } from './forecasting/forecasting.module';
import { GamificationModule } from './gamification/gamification.module';
import { InsightsModule } from './insights/insights.module';
import { TerritoriesModule } from './territories/territories.module';
import { PortalModule } from './portal/portal.module';
import { PartnersModule } from './partners/partners.module';
import { CommunityModule } from './community/community.module';
import { ChatOpsModule } from './chatops/chatops.module';
import { MarketingModule } from './marketing/marketing.module';
import { OmnichannelModule } from './channels/omnichannel.module';
import { Contact360Module } from './contact360/contact360.module';

/**
 * Feature modules. Each stream adds its module here (one line each) and keeps its code in `modules/<name>/`.
 * Modules can inject any core provider (`DbService`, `RecordsService`, `PermissionService`, ...) without imports.
 */
export const FEATURE_MODULES: Type<unknown>[] = [
  UsageModule, // S7 (global: UsageService)
  SubscriptionModule, // W23-A: plans, invoices, card payments
  WorkspaceAdminModule, // W5-D
  AuditModule, // S7 (global: AuditService)
  SecurityModule, // S1: identity, security, permissions, workspace
  DataModelModule, // S3: formulas, validation, dedup, search, GraphQL, metadata-advanced
  ViewsModule, // S2
  DashboardsModule, // S2
  ImportExportModule, // S2
  S4Module, // S4: layouts, navigation, activities, files, timeline, notifications
  EmailModule, // S6: email, calendar, campaigns
  WorkflowsModule, // S5
  AiModule, // S7
  McpModule, // S7
  AppsModule, // S8
  TerritoriesModule, // W4-7
  ForecastingModule, // W4-7
  GamificationModule, // W4-7
  InsightsModule, // W4-7
  ContactCentreModule, // W4-6: telephony, dispositions, scripting, QA, wallboards
  SalesModule, // W4-1: accounts, pipelines, opportunity extras
  LeadsModule, // W4-1: leads, assignment, conversion, capture
  DocumentsModule, // W4-10: documents, e-signature, buttons, check-ins, sandboxes
  ComplianceModule, // W4-9: consent, DND, DSAR, retention, legal hold, field encryption
  PortalModule, // W4-8: portal framework, customer and BPO portals
  PartnersModule, // W4-8: partner programme and portal
  CommunityModule, // W4-8: community forums
  ChatOpsModule, // W4-8: Slack and Teams
  ServiceDeskModule, // W4-3: tickets, SLAs, business hours, knowledge base, surveys
  MarketingModule, // W4-4: marketing automation
  OmnichannelModule, // W4-5: channels, inbox, routing, chatbots, USSD
  CommerceModule, // W4-2: catalog, quotes, billing-docs, payments
  Contact360Module, // W12-B: record follow, contact profile
];
