import { Module, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { z } from 'zod';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import { ButtonsController } from '../buttons/buttons.controller';
import { ButtonsService } from '../buttons/buttons.service';
import { CheckinsController } from '../checkins/checkins.controller';
import { CheckinsService } from '../checkins/checkins.service';
import { S4Module } from '../common/s4.module';
import { EsignController, EsignPublicController } from '../esign/esign.controller';
import { EsignService } from '../esign/esign.service';
import { SandboxesController } from '../sandboxes/sandboxes.controller';
import { SandboxesService } from '../sandboxes/sandboxes.service';
import { registerTimelineActivityType } from '../timeline/timeline.registry';
import { ViewsModule } from '../views/views.module';
import { RunEngineService } from '../workflows/run-engine.service';
import { WorkflowsModule } from '../workflows/workflows.module';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { LibraryService } from './library.service';
import { DOCUMENT_PORT, DocumentPortService } from './port';
import { registerW410Objects } from './standard-objects';
import { TemplateBodySchema } from './template';

registerW410Objects();
for (const [name, label, icon] of [
  ['esign.sent', 'Sent for signature', 'pen-tool'], ['esign.viewed', 'Signing link opened', 'eye'],
  ['esign.declined', 'Signature declined', 'x-circle'], ['esign.completed', 'Signed by everyone', 'check-circle'],
] as const) registerTimelineActivityType({ name, label, icon });

/** Envelope status and files are driven by the e-sign service; the records API may read them but never fake them. */
const ENVELOPE_LOCKED = ['status', 'sourceFileId', 'signedFileId', 'certificateFileId', 'documentHash', 'signedHash', 'sentAt', 'completedAt', 'targetObject', 'targetId'];
const DELETABLE = new Set(['DRAFT', 'VOIDED', 'DECLINED', 'EXPIRED']);

const DOC_EVENTS = ['document.sent', 'document.viewed', 'document.signer_signed', 'document.signed', 'document.declined', 'document.voided'];

/**
 * W4-10: documents (templates, PDF/DOCX, library), e-signature, custom buttons, field-sales check-ins and the map,
 * and configuration sandboxes. One module so the orchestrator hand-merges a single line.
 * Exposes `DOCUMENT_PORT` (see ./port.ts) for W4-2.
 */
@Module({
  imports: [S4Module, WorkflowsModule, ViewsModule],
  controllers: [DocumentsController, EsignController, EsignPublicController, ButtonsController, CheckinsController, SandboxesController],
  providers: [
    DocumentsService, LibraryService, EsignService, DocumentPortService, ButtonsService, CheckinsService, SandboxesService,
    { provide: DOCUMENT_PORT, useExisting: DocumentPortService },
  ],
  exports: [DOCUMENT_PORT, DocumentPortService, DocumentsService, EsignService, LibraryService],
})
export class DocumentsModule implements OnModuleInit {
  constructor(
    private readonly hooks: RecordWriteHookRegistry,
    private readonly engine: RunEngineService,
    private readonly docs: DocumentsService,
  ) {}

  onModuleInit(): void {
    this.hooks.register({
      id: 'w410-envelope-guard', objects: ['esignEnvelope'], ops: ['create', 'update', 'delete'], order: 60,
      run: ({ op, before, patch }) => {
        if (op === 'create') throw new UnprocessableEntityException({ message: 'Create envelopes with POST /esign/envelopes', errors: [] });
        if (op === 'delete' && before && !DELETABLE.has(String(before.status))) {
          throw new UnprocessableEntityException({ message: 'A sent or completed envelope is a legal record and cannot be deleted. Void it first.', errors: [] });
        }
        if (op === 'update') {
          const errors = ENVELOPE_LOCKED.filter((f) => f in patch && patch[f] !== before?.[f]).map((field) => ({ field, message: 'Managed by the e-signature service' }));
          if (errors.length) throw new UnprocessableEntityException({ message: 'These fields cannot be edited directly', errors });
        }
      },
    });
    this.hooks.register({
      id: 'w410-template-body', objects: ['documentTemplate'], ops: ['create', 'update'], order: 60,
      run: ({ patch }) => {
        if (!('body' in patch)) return;
        const r = TemplateBodySchema.safeParse(patch.body);
        if (!r.success) {
          const i = r.error.issues[0];
          throw new UnprocessableEntityException({ message: 'Invalid template body', errors: [{ field: 'body', message: `${i?.path.join('.') || 'body'}: ${i?.message ?? 'invalid'}` }] });
        }
      },
    });

    // Workflow integration: a trigger for e-sign status events and an action that renders a document.
    this.engine.triggers.register({
      type: 'ext.document',
      settings: z.object({ event: z.enum(['sent', 'viewed', 'signer_signed', 'signed', 'declined', 'voided']).default('signed') }).passthrough(),
      eventTypes: DOC_EVENTS,
      matches: (settings, event) => event.type === `document.${(settings.event as string | undefined) ?? 'signed'}`,
      buildPayload: (e) => ({ type: e.type, ...e.payload }),
    });
    this.engine.actions.register({
      type: 'ext.generate_document',
      settings: z.object({ templateId: z.string().uuid(), object: z.string().optional(), recordId: z.string().uuid().optional(), format: z.enum(['pdf', 'docx']).default('pdf'), fileName: z.string().optional() }),
      run: async (settings, ctx) => {
        const rc = this.engine.runContext(ctx.tenantId, ctx.workflowId, ctx.state.causation);
        const g = await this.docs.generate(rc, settings as never);
        return { kind: 'ok', output: { fileId: g.file.id, libraryItemId: g.item.id, name: g.item.name, sha256: g.sha256, missingFields: g.missing } };
      },
    });
  }
}
