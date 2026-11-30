import { Module } from '@nestjs/common';
import { S2CommonModule } from '../common/s2-common.module';
import { BulkService } from './bulk.service';
import { ExportService } from './export.service';
import { ExportDownloadController, ImportExportController } from './import-export.controller';
import { ImportService } from './import.service';

@Module({
  imports: [S2CommonModule],
  controllers: [ImportExportController, ExportDownloadController],
  providers: [ExportService, ImportService, BulkService],
  exports: [ExportService, ImportService],
})
export class ImportExportModule {}
