import type { Type } from '@nestjs/common';
import { AiModule } from './ai/ai.module';
import { AuditModule } from './audit/audit.module';
import { McpModule } from './mcp/mcp.module';
import { UsageModule } from './usage/usage.module';
import { WorkflowsModule } from './workflows/workflows.module';
import { AppsModule } from './apps';
import { S4Module } from './common/s4.module';
import { DataModelModule } from './metadata-advanced/data-model.module';
import { SecurityModule } from './security/security.module';
import { DashboardsModule } from './dashboards/dashboards.module';
import { ImportExportModule } from './import-export/import-export.module';
import { ViewsModule } from './views/views.module';

/**
 * Feature modules. Each stream adds its module here (one line each) and keeps its code in `modules/<name>/`.
 * Modules can inject any core provider (`DbService`, `RecordsService`, `PermissionService`, ...) without imports.
 */
export const FEATURE_MODULES: Type<unknown>[] = [
  UsageModule, // S7 (global: UsageService)
  AuditModule, // S7 (global: AuditService)
  AiModule, // S7
  McpModule, // S7
  WorkflowsModule, // S5
];
export const FEATURE_MODULES: Type<unknown>[] = [AppsModule];
export const FEATURE_MODULES: Type<unknown>[] = [S4Module];
export const FEATURE_MODULES: Type<unknown>[] = [DataModelModule];
export const FEATURE_MODULES: Type<unknown>[] = [SecurityModule];
  // S2: views, dashboards, import/export
  ViewsModule, DashboardsModule, ImportExportModule,
