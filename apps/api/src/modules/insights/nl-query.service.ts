import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { badRequest } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { AiGateway } from '../ai/gateway/gateway.service';
import { RECORDS_GATEWAY, type ObjectMeta, type RecordsGateway } from '../common/records-gateway';
import { ChartService, type ChartResponse } from '../dashboards/chart.service';
import { acceptLlmAnswer, catalogueText, heuristicParse, LLM_RESPONSE_SCHEMA, type NlResult } from './nl-query';

const CANDIDATE_OBJECTS = ['opportunity', 'lead', 'company', 'person', 'task'];

@Injectable()
export class NlQueryService {
  private readonly log = new Logger('NlQueryService');

  constructor(
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
    private readonly charts: ChartService,
    @Optional() private readonly ai?: AiGateway,
  ) {}

  private async catalogue(ctx: RequestContext): Promise<ObjectMeta[]> {
    const out: ObjectMeta[] = [];
    for (const name of CANDIDATE_OBJECTS) {
      const m = await this.gateway.getObject(ctx, name).catch(() => null);
      if (m) out.push(m);
    }
    return out;
  }

  /**
   * Turns a question into a chart request over objects the caller can read. The model only ever sees field names and types
   * of readable fields, never record data; its answer is validated against the same metadata. If the model is off, over its
   * limit, or answers badly, a rule-based parser handles the common shapes ("deals won last quarter by region").
   */
  async translate(ctx: RequestContext, question: string): Promise<NlResult> {
    const q = question.trim();
    if (q.length < 3 || q.length > 500) throw badRequest('Ask a question between 3 and 500 characters');
    const objects = await this.catalogue(ctx);
    if (this.ai) {
      try {
        const res = await this.ai.complete({
          ctx, purpose: 'revenue.nl_report', tier: 'fast', maxTokens: 400, responseSchema: LLM_RESPONSE_SCHEMA,
          system: `Convert the user question into a report definition as JSON. Use only these objects and fields. Filters use {field:{eq|neq|gt|gte|lt|lte|in|between|isEmpty|relative:value}} and may be combined with {and:[...]}; relative takes {direction:"past"|"next"|"this",unit:"day|week|month|quarter|year",amount:n}. aggregate.op is one of count,sum,avg,min,max; sum and avg need a numeric field such as amount.amountMinor. groupBy may take granularity day|week|month|quarter|year for dates.\n${catalogueText(objects)}`,
          messages: [{ role: 'user', content: q }],
        });
        const accepted = acceptLlmAnswer(res.text, objects);
        if (accepted) return accepted;
      } catch (e) {
        this.log.debug(`LLM translation skipped: ${(e as Error).message}`);
      }
    }
    const h = heuristicParse(q, objects);
    if (!h) throw badRequest('I could not work out which records you mean. Try naming them, e.g. "deals won last quarter by region".');
    return h;
  }

  async ask(ctx: RequestContext, question: string): Promise<{ translation: NlResult; chart: ChartResponse }> {
    const translation = await this.translate(ctx, question);
    return { translation, chart: await this.charts.run(ctx, translation.request) };
  }
}
