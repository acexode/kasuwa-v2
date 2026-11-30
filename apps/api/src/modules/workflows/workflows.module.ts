import { Module } from '@nestjs/common';
import { ApprovalsService } from '../approvals/approvals.service';
import { LogicFunctionsService } from '../logic-functions/logic-functions.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { BlueprintService } from './gating/blueprint.service';
import { WorkflowQueues } from './queues';
import { RunEngineService } from './run-engine.service';
import { WorkflowEventsService } from './workflow-events.service';
import { ApprovalsController, BlueprintController, LogicFunctionsController, PublicController, WebhooksController, WorkflowsController } from './workflows.controller';
import { WorkflowsRuntime } from './workflows.runtime';
import { WorkflowsService } from './workflows.service';

/**
 * S5 feature module: workflows, approvals, stage gating (Blueprint), outbound webhooks, logic functions.
 * One Nest module for all four folders because the pieces depend on each other (a run resumes on an approval,
 * a workflow step calls a function). Other streams extend it through `RunEngineService.actions/.triggers`.
 */
@Module({
  controllers: [WorkflowsController, ApprovalsController, BlueprintController, WebhooksController, LogicFunctionsController, PublicController],
  providers: [WorkflowQueues, RunEngineService, WorkflowsService, WorkflowEventsService, ApprovalsService, BlueprintService, WebhooksService, LogicFunctionsService, WorkflowsRuntime],
  exports: [RunEngineService, WorkflowEventsService, WorkflowsService, ApprovalsService, LogicFunctionsService, WorkflowQueues],
})
export class WorkflowsModule {}
