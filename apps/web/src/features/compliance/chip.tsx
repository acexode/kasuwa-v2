import type { ReactNode } from 'react';
import { Tag } from '@kasuwa/ui';

const COLOR = { success: 'green', warning: 'orange', danger: 'red', neutral: 'gray' } as const;

/** Status pill with a semantic tone, built on the kit's Tag so it follows the design tokens. */
export function Chip({ tone, children }: { tone: keyof typeof COLOR; children: ReactNode }) {
  return <Tag color={COLOR[tone]}>{children}</Tag>;
}
