import { Module } from '@nestjs/common';
import { S2CommonModule } from '../common/s2-common.module';
import { ChartService } from './chart.service';
import { DashboardService } from './dashboard.service';
import { DashboardsController } from './dashboards.controller';
import { ReportService } from './report.service';
import { ScheduleService } from './schedule.service';

@Module({
  imports: [S2CommonModule],
  controllers: [DashboardsController],
  providers: [ChartService, DashboardService, ReportService, ScheduleService],
  exports: [ChartService, DashboardService, ReportService],
})
export class DashboardsModule {}
