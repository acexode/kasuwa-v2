import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { CreateViewSchema, FavouriteSchema, ReorderSchema, UpdateViewSchema } from './view.schemas';
import { ViewService } from './view.service';

@ApiTags('views')
@Controller()
@TenantRoute()
export class ViewsController {
  constructor(
    private readonly views: ViewService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
  ) {}

  /** Accepts `objectId` or the object's api name (`object=company`). */
  @Get('views')
  async list(@Ctx() ctx: RequestContext, @Query('objectId') objectId?: string, @Query('object') object?: string) {
    const key = objectId ?? object;
    if (!key) throw badRequest('objectId or object is required');
    const obj = await this.gateway.getObject(ctx, key);
    return { data: await this.views.list(ctx, obj.id) };
  }

  /** Settings > Saved views: every shared view in the workspace (needs the VIEWS flag). */
  @Get('views/overview')
  async overview(@Ctx() ctx: RequestContext) {
    return { data: await this.views.overview(ctx) };
  }

  @Post('views')
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const input = parse(CreateViewSchema, body, 'View');
    return { data: await this.views.create(ctx, input) };
  }

  @Post('views/reorder')
  @HttpCode(204)
  async reorder(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    await this.views.reorder(ctx, parse(ReorderSchema, body).ids);
  }

  @Get('views/:id')
  async get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.views.get(ctx, id) };
  }

  @Patch('views/:id')
  async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.views.update(ctx, id, parse(UpdateViewSchema, body, 'View')) };
  }

  @Delete('views/:id')
  @HttpCode(204)
  async remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.views.remove(ctx, id);
  }

  @Post('views/:id/duplicate')
  async duplicate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.views.duplicate(ctx, id) };
  }

  @Get('favourites')
  async favourites(@Ctx() ctx: RequestContext) {
    return { data: await this.views.listFavourites(ctx) };
  }

  @Post('favourites')
  async addFavourite(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.views.addFavourite(ctx, parse(FavouriteSchema, body, 'Favourite')) };
  }

  @Post('favourites/reorder')
  @HttpCode(204)
  async reorderFavourites(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    await this.views.reorderFavourites(ctx, parse(ReorderSchema, body).ids);
  }

  @Delete('favourites/:id')
  @HttpCode(204)
  async removeFavourite(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.views.removeFavourite(ctx, id);
  }
}
