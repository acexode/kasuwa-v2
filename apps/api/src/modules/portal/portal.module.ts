import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { raw } from 'express';
import { S4Module } from '../common/s4.module';
import { BpoPortalController } from './bpo.controller';
import { BpoPortalService } from './bpo.service';
import { PortalGuard, PortalSessionResolver } from './portal-auth';
import { defaultSsoVerifier, PORTAL_SSO_VERIFIER, PortalAuthService } from './portal-auth.service';
import { MAX_PORTAL_UPLOAD_BYTES, PortalCustomerService } from './portal-customer.service';
import { PortalAdminController, PortalPublicController, PortalSelfController } from './portal.controller';
import { defaultDnsResolver, DNS_TXT_RESOLVER, PortalService } from './portal.service';
import { LogPortalMail, PORTAL_MAIL_PORT } from './ports';

/**
 * W4-8 portal framework. Global so the partner and community modules reuse `PortalGuard` without importing it.
 * Ports (SERVICE_PORTAL_PORT, BPO_PORTAL_PORT, LEAD_PORT, PRICING_PORT) are optional: unbound means "not available".
 */
@Global()
@Module({
  imports: [S4Module],
  controllers: [PortalAdminController, PortalPublicController, PortalSelfController, BpoPortalController],
  providers: [
    PortalService, PortalAuthService, PortalSessionResolver, PortalGuard, PortalCustomerService, BpoPortalService,
    { provide: PORTAL_MAIL_PORT, useClass: LogPortalMail },
    { provide: PORTAL_SSO_VERIFIER, useValue: defaultSsoVerifier },
    { provide: DNS_TXT_RESOLVER, useValue: defaultDnsResolver },
  ],
  exports: [PortalService, PortalAuthService, PortalSessionResolver, PortalGuard, PORTAL_MAIL_PORT],
})
export class PortalModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // File uploads arrive as raw bytes; the global JSON parser ignores this content type.
    consumer.apply(raw({ type: 'application/octet-stream', limit: MAX_PORTAL_UPLOAD_BYTES })).forRoutes('portal/files');
  }
}
