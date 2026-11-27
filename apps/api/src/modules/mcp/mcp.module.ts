import { Module } from '@nestjs/common';
import { McpAdminController } from './mcp-admin.controller';
import { McpAuthService } from './mcp-auth.service';
import { McpClientService } from './mcp-client.service';
import { McpServerService } from './mcp-server.service';
import { McpRoutes } from './mcp.routes';

@Module({
  controllers: [McpAdminController],
  providers: [McpAuthService, McpServerService, McpClientService, McpRoutes],
  exports: [McpAuthService, McpClientService],
})
export class McpModule {}
