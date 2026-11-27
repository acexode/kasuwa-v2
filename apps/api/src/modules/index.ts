import type { Type } from '@nestjs/common';
import { DataModelModule } from './metadata-advanced/data-model.module';

/**
 * Feature modules. Each stream adds its module here (one line each) and keeps its code in `modules/<name>/`.
 * Modules can inject any core provider (`DbService`, `RecordsService`, `PermissionService`, ...) without imports.
 */
export const FEATURE_MODULES: Type<unknown>[] = [DataModelModule];
