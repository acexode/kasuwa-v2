import type Redis from 'ioredis';
import { DbService } from '../../src/core/db/db.service';
import { ChatService } from '../../src/modules/ai/chat/chat.service';
import { AiGateway } from '../../src/modules/ai/gateway/gateway.service';
import { registerBuiltinTools } from '../../src/modules/ai/tools/builtin';
import { ToolRegistry } from '../../src/modules/ai/tools/registry';
import { SkillService } from '../../src/modules/ai/skills/skill.service';
import { AgentService } from '../../src/modules/ai/agents/agent.service';
import { UsageService } from '../../src/modules/usage/usage.service';
import { makeDb, makeRedis } from './helpers';
import { DenyList, MemoryRecords } from './memory-records';

export type Stack = ReturnType<typeof buildStack>;

/** Wires the AI services by hand (no Nest container) against the test database and mock provider. */
export function buildStack() {
  const dbs: DbService = makeDb();
  const redis: Redis = makeRedis();
  const usage = new UsageService(dbs, redis);
  const gateway = new AiGateway(dbs, usage);
  const registry = new ToolRegistry();
  const records = new MemoryRecords();
  const perms = new DenyList();
  const skills = new SkillService(dbs);
  skills.registerTools(registry);
  registerBuiltinTools(registry, { records, permissions: perms, gateway });
  const chat = new ChatService(dbs, gateway, registry, skills, records, perms);
  const agents = new AgentService(dbs, gateway, registry, usage, redis);
  return {
    agents,
    dbs,
    redis,
    usage,
    gateway,
    registry,
    records,
    perms,
    skills,
    chat,
    async close() {
      redis.disconnect();
      await dbs.onApplicationShutdown();
    },
  };
}
