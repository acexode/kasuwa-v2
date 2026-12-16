import { Controller, Get } from '@nestjs/common';
import { getRequestContext } from '../../core/request-context/request-context';
import { TenantRoute } from '../common/foundation';
import { SetupService } from './setup.service';

@Controller('setup')
@TenantRoute()
export class SetupController {
  constructor(private readonly setup: SetupService) {}

  @Get('progress')
  async progress() {
    return { data: await this.setup.progress(getRequestContext()) };
  }
}
