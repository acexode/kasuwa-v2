import { Module } from '@nestjs/common';
import { S2CommonModule } from '../common/s2-common.module';
import { S4Module } from '../common/s4.module';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { AnomalyService } from './anomaly.service';
import { InsightsController } from './insights.controller';
import { InsightsSchedules } from './insights.schedules';
import { NlQueryService } from './nl-query.service';
import { SCORING_PORT } from './ports';
import { QualityService } from './quality.service';
import { ScoringService } from './scoring.service';
import { WarehouseService } from './warehouse.service';

/** Scoring (`SCORING_PORT`), next-best-action, anomaly alerts, natural-language reports, data quality, mass transfer, warehouse sync. */
@Module({
  imports: [S2CommonModule, S4Module, DashboardsModule],
  controllers: [InsightsController],
  providers: [ScoringService, AnomalyService, NlQueryService, QualityService, WarehouseService, InsightsSchedules, { provide: SCORING_PORT, useExisting: ScoringService }],
  exports: [ScoringService, SCORING_PORT, AnomalyService, QualityService, WarehouseService],
})
export class InsightsModule {}
