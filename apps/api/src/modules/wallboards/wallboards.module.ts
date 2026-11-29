import { Module } from '@nestjs/common';
import { S4Module } from '../common/s4.module';
import { ConnectionsService } from '../telephony/connections.service';
import { TelephonyModule } from '../telephony/telephony.module';
import { DiallerSource } from './dialler.source';
import { ComputedSource, WALLBOARD_SOURCES, type WallboardSource } from './sources';
import { WallboardLiveService } from './live.service';
import { WallboardsController } from './wallboards.controller';
import { WallboardsService } from './wallboards.service';

@Module({
  imports: [TelephonyModule, S4Module],
  controllers: [WallboardsController],
  providers: [
    {
      provide: WALLBOARD_SOURCES,
      inject: [ConnectionsService],
      useFactory: (connections: ConnectionsService): Map<string, WallboardSource> => {
        const computed = new ComputedSource();
        return new Map<string, WallboardSource>([['computed', computed], ['dialler', new DiallerSource(connections, computed)]]);
      },
    },
    WallboardsService,
    WallboardLiveService,
  ],
  exports: [WallboardsService, WALLBOARD_SOURCES],
})
export class WallboardsModule {}
