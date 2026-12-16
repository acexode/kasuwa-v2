import { Module } from '@nestjs/common';
import { S2CommonModule } from '../common/s2-common.module';
import { BulkService } from './bulk.service';
import { ExportService } from './export.service';
import { ExportDownloadController, ImportExportController } from './import-export.controller';
import { ImportService } from './import.service';
import { SuppressionImportService } from './zoho/suppression-import.service';
import { ZohoMigrationController } from './zoho/zoho-migration.controller';
import { ZohoMigrationService } from './zoho/zoho-migration.service';

@Module({
  imports: [S2CommonModule],
  controllers: [ImportExportController, ExportDownloadController, ZohoMigrationController],
  providers: [ExportService, ImportService, BulkService, SuppressionImportService, ZohoMigrationService],
  exports: [ExportService, ImportService],
})
export class ImportExportModule {}
