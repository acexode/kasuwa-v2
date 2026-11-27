import type { Type } from '@nestjs/common';
import { AiModule } from './ai/ai.module';
import { AppsModule } from './apps';
import { AuditModule } from './audit/audit.module';
import { S4Module } from './common/s4.module';
import { DashboardsModule } from './dashboards/dashboards.module';
import { ImportExportModule } from './import-export/import-export.module';
import { McpModule } from './mcp/mcp.module';
import { DataModelModule } from './metadata-advanced/data-model.module';
import { SecurityModule } from './security/security.module';
import { UsageModule } from './usage/usage.module';
import { ViewsModule } from './views/views.module';
import { EmailModule } from './messaging/s6.module';
import { WorkflowsModule } from './workflows/workflows.module';
import { PortalModule } from './portal/portal.module';
import { PartnersModule } from './partners/partners.module';
import { CommunityModule } from './community/community.module';
import { ChatOpsModule } from './chatops/chatops.module';

/**
 * Feature modules. Each stream adds its module here (one line each) and keeps its code in `modules/<name>/`.
 * Modules can inject any core provider (`DbService`, `RecordsService`, `PermissionService`, ...) without imports.
 */
export const FEATURE_MODULES: Type<unknown>[] = [
  UsageModule, // S7 (global: UsageService)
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
  PortalModule, // W4-8: portal framework, customer and BPO portals
  PartnersModule, // W4-8: partner programme and portal
  CommunityModule, // W4-8: community forums
  ChatOpsModule, // W4-8: Slack and Teams
];
