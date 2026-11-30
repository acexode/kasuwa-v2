import { Module } from '@nestjs/common';
import { S2CommonModule } from '../common/s2-common.module';
import { AdvancedChartService } from './advanced-chart.service';
import { ChartService } from './chart.service';
import { DashboardService } from './dashboard.service';
import { DashboardsController } from './dashboards.controller';
import { JoinedReportService } from './joined-report.service';
import { JoinedReportsController } from './joined-reports.controller';
import { ReportService } from './report.service';
import { ScheduleService } from './schedule.service';

@Module({
  imports: [S2CommonModule],
  controllers: [DashboardsController, JoinedReportsController],
  providers: [ChartService, AdvancedChartService, DashboardService, ReportService, JoinedReportService, ScheduleService],
  exports: [ChartService, AdvancedChartService, DashboardService, ReportService, JoinedReportService],
})
export class DashboardsModule {}
