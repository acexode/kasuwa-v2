import { Module } from '@nestjs/common';
import { S2CommonModule } from '../common/s2-common.module';
import { ViewService } from './view.service';
import { ViewsController } from './views.controller';

@Module({ imports: [S2CommonModule], controllers: [ViewsController], providers: [ViewService], exports: [ViewService] })
export class ViewsModule {}
