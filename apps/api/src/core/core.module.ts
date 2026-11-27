import { Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { AuthStrategyRegistry } from './auth/auth-strategy';
import { BearerJwtStrategy } from './auth/bearer-jwt.strategy';
import { JwtAuthGuard, TenantGuard, ThrottleGuard } from './auth/guards';
import { JwtKeysService } from './auth/jwt-keys.service';
import { APP_CONFIG, loadConfig } from './config/config';
import { EncryptionService } from './crypto/encryption.service';
import { FieldEncryptionService } from './crypto/field-encryption.service';
import { DbService } from './db/db.service';
import { OutboxDispatcher } from './events/dispatcher.service';
import { EventRegistry } from './events/event-registry';
import { OutboxService } from './events/outbox.service';
import { EventsController, RealtimeHub, RealtimePublisher } from './events/realtime';
import { WorkerRegistry } from './events/worker-registry';
import { WorkersService } from './events/workers.service';
import { HealthController } from './http/health.controller';
import { IdempotencyInterceptor } from './http/idempotency.interceptor';
import { MaintenanceService } from './maintenance/maintenance.service';
import { MetadataController } from './metadata/metadata.controller';
import { MetadataService } from './metadata/metadata.service';
import { PermissionService } from './permissions/permission.service';
import { RecordsController } from './records/records.controller';
import { DefaultFormulaPort, FORMULA_PORT } from './records/formula-port';
import { RecordWriteHookRegistry } from './records/write-hooks';
import { RecordsService } from './records/records.service';
import { RecordLinksService } from './records/record-links.service';
import { RedisModule } from './redis/redis.module';
import { ProvisioningService } from './tenancy/provisioning.service';
import { TenancyController } from './tenancy/tenancy.controller';
import { TimelineService } from './timeline/timeline.service';

const providers = [
  { provide: APP_CONFIG, useFactory: loadConfig },
  DbService, EncryptionService, FieldEncryptionService, JwtKeysService,
  AuthStrategyRegistry, BearerJwtStrategy, AuthService, JwtAuthGuard, TenantGuard, ThrottleGuard,
  MetadataService, PermissionService, RecordsService, RecordLinksService, RecordWriteHookRegistry, ProvisioningService,
  OutboxService, EventRegistry, OutboxDispatcher, WorkerRegistry, WorkersService, RealtimePublisher, RealtimeHub,
  TimelineService, MaintenanceService, IdempotencyInterceptor,
  { provide: FORMULA_PORT, useClass: DefaultFormulaPort },
];

/**
 * Foundation providers. Global: feature modules inject `DbService`, `RecordsService`, `PermissionService`,
 * `MetadataService`, `OutboxService`, ... and use `@TenantRoute()` without importing anything.
 */
@Global()
@Module({
  imports: [DiscoveryModule, RedisModule],
  controllers: [HealthController, AuthController, TenancyController, MetadataController, RecordsController, EventsController],
  providers,
  exports: providers,
})
export class CoreModule {}
