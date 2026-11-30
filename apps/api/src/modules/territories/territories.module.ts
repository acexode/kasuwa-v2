import { Module } from '@nestjs/common';
import { S2CommonModule } from '../common/s2-common.module';
import './objects';
import { TERRITORY_PORT } from './ports';
import { TerritoriesController } from './territories.controller';
import { TerritoryHooks } from './territory.hooks';
import { TerritoryService } from './territory.service';

/** Territory models, rule-based account assignment and `TERRITORY_PORT` (wave 5 binds the consumers). */
@Module({
  imports: [S2CommonModule],
  controllers: [TerritoriesController],
  providers: [TerritoryService, TerritoryHooks, { provide: TERRITORY_PORT, useExisting: TerritoryService }],
  exports: [TerritoryService, TERRITORY_PORT],
})
export class TerritoriesModule {}
