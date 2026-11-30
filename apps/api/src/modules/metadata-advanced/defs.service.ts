import { Injectable } from '@nestjs/common';
import { notFound } from '../../core/http/problem';
import type { Tx } from '../../core/db/db.service';
import { loadObjectDefs, type ObjectDef, type ObjectDefs } from './object-def';

/** Loads the S3 view of metadata (fields with their storage details) inside a tenant transaction. */
@Injectable()
export class DefsService {
  load(tx: Tx): Promise<ObjectDefs> {
    return loadObjectDefs(tx);
  }

  async object(tx: Tx, apiName: string): Promise<{ defs: ObjectDefs; object: ObjectDef }> {
    const defs = await this.load(tx);
    const object = defs.byApiName.get(apiName);
    if (!object) throw notFound(`Unknown object "${apiName}"`);
    return { defs, object };
  }

  async objectById(tx: Tx, id: string): Promise<{ defs: ObjectDefs; object: ObjectDef }> {
    const defs = await this.load(tx);
    const object = defs.byId.get(id);
    if (!object) throw notFound('Object not found');
    return { defs, object };
  }
}
