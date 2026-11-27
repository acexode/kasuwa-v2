'use client';

import { RecordView } from './record-view';

export type RecordPanelProps = { object: string; id: string; tenant: string };

/** Default export so it can be lazy-loaded by the side-panel registry. */
export default function RecordPanel({ object, id }: RecordPanelProps) {
  return <RecordView object={object} id={id} />;
}
