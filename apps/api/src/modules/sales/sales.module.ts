import { Module } from '@nestjs/common';
import { S4Module } from '../common/s4.module';
import './standard-objects';
import { AccountsService } from './accounts.service';
import { PipelinesService } from './pipelines.service';
import { RottingService } from './rotting.service';
import { SalesController } from './sales.controller';
import { SalesHooks } from './sales.hooks';

/**
 * W4-1 sales core: accounts (hierarchy, households, relationship map, 360 summary), tags and pipelines (stages,
 * rotting, guided selling, splits). The objects themselves are standard objects served by the generic records API.
 */
@Module({
  imports: [S4Module],
  controllers: [SalesController],
  providers: [PipelinesService, AccountsService, RottingService, SalesHooks],
  exports: [PipelinesService, AccountsService, RottingService],
})
export class SalesModule {}
