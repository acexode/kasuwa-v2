import { Global, Module } from '@nestjs/common';
import { S4Module } from '../common/s4.module';
import { CONSENT_PORT } from '../consent/consent.port';
import { ConsentController } from '../consent/consent.controller';
import { ConsentService } from '../consent/consent.service';
import { DndService } from '../consent/dnd.service';
import { DsarService } from '../privacy/dsar.service';
import { PrivacyController } from '../privacy/privacy.controller';
import { CertificateService } from './certificate.service';
import { ComplianceController } from './compliance.controller';
import { FieldEncryptionAdminService } from './field-encryption-admin.service';
import { LegalHoldService } from './legal-hold.service';
import { RegistersService } from './registers.service';
import { RetentionService } from './retention.service';
import { OptinPublicController } from './optin.public.controller';
import { OptinService } from './optin.service';
import { KeyRotationService } from './key-rotation.service';
import './standard-objects';

/**
 * W4-9: consent ledger, DND, DSAR, retention, legal hold, field encryption admin and the compliance registers.
 * Global so other streams can inject `CONSENT_PORT` (use `@Optional()` and deny when it is missing).
 */
@Global()
@Module({
  imports: [S4Module],
  controllers: [ConsentController, ComplianceController, PrivacyController, OptinPublicController],
  providers: [
    ConsentService, DndService, LegalHoldService, CertificateService, RetentionService, FieldEncryptionAdminService, RegistersService, DsarService, OptinService, KeyRotationService,
    { provide: CONSENT_PORT, useExisting: ConsentService },
  ],
  exports: [CONSENT_PORT, OptinService, KeyRotationService, ConsentService, LegalHoldService, DndService, CertificateService],
})
export class ComplianceModule {}
