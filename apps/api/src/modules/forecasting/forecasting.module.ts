import { Module } from '@nestjs/common';
import { registerStandardObject } from '../../core/metadata/standard-objects';
import { S2CommonModule } from '../common/s2-common.module';
import { S4Module } from '../common/s4.module';
import { ForecastRemindersService } from './forecast-reminders.service';
import { FiscalService } from './fiscal.service';
import { ForecastingController } from './forecasting.controller';
import { ForecastService } from './forecast.service';
import { HomeFiguresService } from './home-figures.service';

registerStandardObject({
  apiName: 'quota', labelSingular: 'Quota', labelPlural: 'Quotas', icon: 'target', tableName: 'quota', labelIdentifierField: 'name', programmeScoped: true,
  fields: [
    { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
    {
      apiName: 'ownerType', label: 'Owner type', type: 'SELECT', isNullable: false, defaultValue: 'USER',
      options: [
        { value: 'USER', label: 'User', position: 0 }, { value: 'TEAM', label: 'Team', position: 1 }, { value: 'TERRITORY', label: 'Territory', position: 2 },
      ],
    },
    { apiName: 'ownerId', label: 'Owner', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } },
    { apiName: 'territoryId', label: 'Territory', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'territory' } },
    { apiName: 'periodId', label: 'Fiscal period', type: 'UUID', isNullable: false },
    { apiName: 'amountMinor', label: 'Quota (minor units)', type: 'NUMBER', isNullable: false, defaultValue: 0, settings: { kind: 'bigint' } },
    { apiName: 'currencyCode', label: 'Currency', type: 'TEXT', isNullable: false, defaultValue: 'NGN' },
  ],
});

@Module({
  imports: [S2CommonModule, S4Module],
  controllers: [ForecastingController],
  providers: [FiscalService, ForecastService, HomeFiguresService, ForecastRemindersService],
  exports: [FiscalService, ForecastService],
})
export class ForecastingModule {}
