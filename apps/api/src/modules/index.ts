import type { Type } from '@nestjs/common';
import { AppsModule } from './apps';

/**
 * Feature modules. Each stream adds its module here (one line each) and keeps its code in `modules/<name>/`.
 * Modules can inject any core provider (`DbService`, `RecordsService`, `PermissionService`, ...) without imports.
 */
export const FEATURE_MODULES: Type<unknown>[] = [AppsModule];
