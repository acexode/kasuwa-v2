import { Module } from '@nestjs/common';
import { S4Module } from '../common/s4.module';
import { DataModelModule } from '../metadata-advanced/data-model.module';
import '../sales/standard-objects';
import { SalesModule } from '../sales/sales.module';
import { WorkflowsModule } from '../workflows/workflows.module';
import { AssignmentService } from './assignment.service';
import { LeadCaptureService } from './capture.service';
import { ConversionService } from './conversion.service';
import { LeadEvents } from './lead-events.service';
import { LeadHooks } from './lead.hooks';
import { LEAD_PORT } from './lead.port';
import { LeadsController, LeadsPublicController } from './leads.controller';
import { LeadWorkflowRegistrations } from './leads.workflow';
import { MissedCallService } from './missed-call.service';

/** W4-1 leads: lifecycle rules, assignment rules, conversion, capture (provides LEAD_PORT) and missed-call intake. */
@Module({
  imports: [S4Module, DataModelModule, WorkflowsModule, SalesModule],
  controllers: [LeadsController, LeadsPublicController],
  providers: [
    AssignmentService, ConversionService, LeadCaptureService, MissedCallService, LeadHooks, LeadEvents, LeadWorkflowRegistrations,
    { provide: LEAD_PORT, useExisting: LeadCaptureService },
  ],
  exports: [LEAD_PORT, AssignmentService, ConversionService, LeadCaptureService, MissedCallService],
})
export class LeadsModule {}
