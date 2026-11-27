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
import './standard-objects';

/**
 * W4-9: consent ledger, DND, DSAR, retention, legal hold, field encryption admin and the compliance registers.
 * Global so other streams can inject `CONSENT_PORT` (use `@Optional()` and deny when it is missing).
 */
@Global()
@Module({
  imports: [S4Module],
  controllers: [ConsentController, ComplianceController, PrivacyController],
  providers: [
    ConsentService, DndService, LegalHoldService, CertificateService, RetentionService, FieldEncryptionAdminService, RegistersService, DsarService,
    { provide: CONSENT_PORT, useExisting: ConsentService },
  ],
  exports: [CONSENT_PORT, ConsentService, LegalHoldService, DndService, CertificateService],
})
export class ComplianceModule {}
