import { sql } from 'drizzle-orm';

/** The kind of stage (WON, LOST, OPEN) an opportunity `o` is in: the pipeline stage's type, or the stage name when the stage is not in a pipeline. */
export const STAGE_TYPE = sql`coalesce((select ps.stage_type from pipeline_stage ps where ps.stage_key = o.stage and ps.deleted_at is null
  and ps.pipeline_id = coalesce(o.pipeline_id, (select id from pipeline where is_default and deleted_at is null limit 1)) limit 1), case when o.stage = 'WON' then 'WON' when o.stage = 'LOST' then 'LOST' else 'OPEN' end)`;
