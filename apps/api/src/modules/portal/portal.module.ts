import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { raw } from 'express';
import { S4Module } from '../common/s4.module';
import { BpoPortalController } from './bpo.controller';
import { BpoPortalService } from './bpo.service';
import { PortalGuard, PortalSessionResolver } from './portal-auth';
import { defaultSsoVerifier, PORTAL_SSO_VERIFIER, PortalAuthService } from './portal-auth.service';
import { defaultOidcClient, OIDC_CLIENT } from './portal-sso';
import { MAX_PORTAL_UPLOAD_BYTES, PortalCustomerService } from './portal-customer.service';
import { PortalSelfServeService } from './portal-selfserve.service';
import { PortalAdminController, PortalPublicController, PortalSelfController } from './portal.controller';
import { defaultDnsResolver, DNS_TXT_RESOLVER, PortalService } from './portal.service';

/**
 * W4-8 portal framework. Global so the partner and community modules reuse `PortalGuard` without importing it.
 * Ports (SERVICE_PORTAL_PORT, BPO_PORTAL_PORT, LEAD_PORT, PRICING_PORT, PORTAL_MAIL_PORT) are bound by the wiring module; unbound means "not available" (mail falls back to the log driver).
 */
@Global()
@Module({
  imports: [S4Module],
  controllers: [PortalAdminController, PortalPublicController, PortalSelfController, BpoPortalController],
  providers: [
    PortalService, PortalAuthService, PortalSessionResolver, PortalGuard, PortalCustomerService, PortalSelfServeService, BpoPortalService,
    { provide: PORTAL_SSO_VERIFIER, useValue: defaultSsoVerifier },
    { provide: OIDC_CLIENT, useValue: defaultOidcClient },
    { provide: DNS_TXT_RESOLVER, useValue: defaultDnsResolver },
  ],
  exports: [PortalService, PortalAuthService, PortalSessionResolver, PortalGuard],
})
export class PortalModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // File uploads arrive as raw bytes; the global JSON parser ignores this content type.
    consumer.apply(raw({ type: 'application/octet-stream', limit: MAX_PORTAL_UPLOAD_BYTES })).forRoutes('portal/files');
  }
}
