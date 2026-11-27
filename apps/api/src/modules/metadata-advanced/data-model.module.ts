import { Module, OnModuleInit } from '@nestjs/common';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import { PermissionService } from '../../core/permissions/permission.service';
import { DedupController } from '../dedup/dedup.controller';
import { DedupService } from '../dedup/dedup.service';
import { FormulaController } from '../formula/formula.controller';
import { FormulaService } from '../formula/formula.service';
import { GraphqlController } from '../graphql/graphql.controller';
import { GraphqlService } from '../graphql/graphql.service';
import { RollupController } from '../formula/rollup.controller';
import { FxController } from '../formula/fx.controller';
import { FxService } from '../formula/fx';
import { RecomputeScheduler } from '../formula/recompute.scheduler';
import { SEARCH_PERMISSIONS, SearchService, type SearchPermissions } from '../search/search.service';
import { SearchController } from '../search/search.controller';
import { ValidationController } from '../validation/validation.controller';
import { ValidationService } from '../validation/validation.service';
import { DataModelSubscribers } from './data-model.subscribers';
import { DefsService } from './defs.service';

const searchPermissions = {
  provide: SEARCH_PERMISSIONS,
  inject: [PermissionService],
  useFactory: (permissions: PermissionService): SearchPermissions => ({
    readableObjects: async (ctx, objects) => {
      const ok: string[] = [];
      for (const o of objects) if ((await permissions.objectAccess(ctx, o)).read) ok.push(o);
      return ok;
    },
  }),
};

/** S3: data model extensions (formulas, validation, dedup, search, FX). */
@Module({
  controllers: [ValidationController, FxController, FormulaController, RollupController, SearchController, DedupController, GraphqlController],
  providers: [
    DefsService, FxService, FormulaService, RecomputeScheduler, ValidationService, DedupService, SearchService,
    searchPermissions, DataModelSubscribers, GraphqlService,
  ],
  exports: [DefsService, FxService, FormulaService, ValidationService, DedupService, SearchService],
})
export class DataModelModule implements OnModuleInit {
  constructor(
    private readonly hooks: RecordWriteHookRegistry,
    private readonly validation: ValidationService,
  ) {}

  onModuleInit(): void {
    this.hooks.register(this.validation.asWriteHook());
  }
}
