import { Injectable, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { FilterSchema } from '@kasuwa/shared';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent, RecordCreatedPayload, RecordUpdatedPayload } from '../../core/events/events.types';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import { systemContext } from '../../core/request-context/request-context';
import { TerritoryService } from './territory.service';

const reject = (field: string, message: string) => new UnprocessableEntityException({ message, errors: [{ field, message }] });
const RULE_FIELDS = ['address', 'employees', 'industry', 'companyId', 'country', 'state'];

/** Keeps territory writes consistent and auto-assigns accounts (and the records that follow them) when they change. */
@Injectable()
export class TerritoryHooks implements OnModuleInit {
  constructor(private readonly hooks: RecordWriteHookRegistry, private readonly svc: TerritoryService) {}

  onModuleInit(): void {
    this.hooks.register({
      id: 'w47.territory.validate', objects: ['territory'], ops: ['create', 'update'],
      run: async ({ tx, id, before, patch }) => {
        const criteria = patch.criteria;
        if (criteria !== undefined && criteria !== null && !FilterSchema.safeParse(criteria).success) throw reject('criteria', 'Rules must be a valid filter');
        if ('parentId' in patch || 'modelId' in patch) {
          const parentId = (patch.parentId ?? before?.parentId) as string | null | undefined;
          const modelId = (patch.modelId ?? before?.modelId) as string | undefined;
          const err = await this.svc.validateParent(tx, id, modelId, parentId);
          if (err) throw reject('parentId', err);
        }
      },
    });
    // Activation re-runs assignment, so it only happens through the activate endpoint.
    this.hooks.register({
      id: 'w47.territoryModel.status', objects: ['territoryModel'], ops: ['create', 'update'],
      run: ({ patch, before }) => {
        if (patch.status === 'ACTIVE' && before?.status !== 'ACTIVE') throw reject('status', 'Use the activate action to make a model active');
        delete patch.activatedAt;
      },
    });
  }

  @OnKasuwaEvent(['record.created', 'record.updated'], { object: 'company' })
  async onCompany(e: KasuwaEvent<RecordCreatedPayload | RecordUpdatedPayload>): Promise<void> {
    await this.follow(e, 'company');
  }

  @OnKasuwaEvent(['record.created', 'record.updated'], { object: 'person' })
  async onPerson(e: KasuwaEvent<RecordCreatedPayload | RecordUpdatedPayload>): Promise<void> {
    await this.follow(e, 'person');
  }

  @OnKasuwaEvent(['record.created', 'record.updated'], { object: 'opportunity' })
  async onOpportunity(e: KasuwaEvent<RecordCreatedPayload | RecordUpdatedPayload>): Promise<void> {
    await this.follow(e, 'opportunity');
  }

  private async follow(e: KasuwaEvent<RecordCreatedPayload | RecordUpdatedPayload>, object: string): Promise<void> {
    const record = ('after' in e.payload ? e.payload.after : e.payload.record) as Record<string, unknown> & { id: string };
    if (e.type === 'record.updated' && !(e.payload as RecordUpdatedPayload).changedFields.some((f) => RULE_FIELDS.includes(f) || f.startsWith('custom'))) return;
    if (!record?.id) return;
    await this.svc.assignRecord(systemContext(e.tenantId), object, record);
  }
}
