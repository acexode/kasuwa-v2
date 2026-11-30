import { All, Controller, Get, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import type { RequestContext } from '../../core/request-context/request-context';
import { GraphqlService } from './graphql.service';

@ApiTags('graphql')
@Controller()
@TenantRoute()
export class GraphqlController {
  constructor(private readonly gql: GraphqlService) {}

  /** GraphQL over HTTP; the schema is generated per tenant from metadata. Same auth and permissions as REST. */
  @All('graphql')
  @ApiOperation({ summary: 'GraphQL endpoint (queries, mutations, aggregates, merge)' })
  async graphql(@Ctx() ctx: RequestContext, @Req() req: Request, @Res() res: Response) {
    const yoga = await this.gql.yogaFor(ctx);
    await yoga(req, res, { ctx });
  }

  @Get('openapi/tenant.json')
  @ApiOperation({ summary: 'OpenAPI document for this workspace, including custom objects and fields' })
  async openapi(@Ctx() ctx: RequestContext) {
    return this.gql.openApiFor(ctx);
  }
}
