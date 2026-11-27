import type { Type } from '@nestjs/common';
import { DashboardsModule } from './dashboards/dashboards.module';
import { ImportExportModule } from './import-export/import-export.module';
import { ViewsModule } from './views/views.module';

/**
 * Feature modules. Each stream adds its module here (one line each) and keeps its code in `modules/<name>/`.
 * Modules can inject any core provider (`DbService`, `RecordsService`, `PermissionService`, ...) without imports.
 */
export const FEATURE_MODULES: Type<unknown>[] = [
  // S2: views, dashboards, import/export
  ViewsModule, DashboardsModule, ImportExportModule,
];
