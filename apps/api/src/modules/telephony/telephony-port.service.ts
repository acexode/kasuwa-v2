import { Injectable } from '@nestjs/common';
import { CallsService } from './calls.service';
import type { TelephonyPort } from './ports';

/** `TELEPHONY_PORT` implementation: what W4-1 (click-to-call on leads) and W4-3 (call history on tickets) consume. */
@Injectable()
export class TelephonyPortService implements TelephonyPort {
  constructor(private readonly calls: CallsService) {}

  clickToCall: TelephonyPort['clickToCall'] = (ctx, input) => this.calls.clickToCall(ctx, input);
  callHistory: TelephonyPort['callHistory'] = (ctx, target, limit) => this.calls.history(ctx, target.object, target.id, limit);
}
