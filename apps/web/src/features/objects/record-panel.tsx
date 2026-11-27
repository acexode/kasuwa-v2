'use client';

import { RecordNavControls } from '@/features/record-page/record-nav-controls';
import { replaceSidePanel } from '@/shell/registry/side-panels';
import { RecordView } from './record-view';

export type RecordPanelProps = { object: string; id: string; tenant: string };

/** Default export so it can be lazy-loaded by the side-panel registry. */
export default function RecordPanel({ object, id, tenant }: RecordPanelProps) {
  return (
    <>
      <div className="flex justify-end border-b border-border px-3 py-1">
        <RecordNavControls object={object} id={id} go={(to) => replaceSidePanel('record', { object, id: to, tenant })} />
      </div>
      <RecordView object={object} id={id} />
    </>
  );
}
