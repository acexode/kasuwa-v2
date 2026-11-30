import { Suspense } from 'react';
import { McpAuthorize } from '@/features/settings/ai/mcp-authorize';

export default function Page() {
  return (
    <Suspense>
      <McpAuthorize />
    </Suspense>
  );
}
