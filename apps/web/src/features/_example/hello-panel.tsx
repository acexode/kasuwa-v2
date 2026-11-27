'use client';

import { Button } from '@kasuwa/ui';
import { openSidePanel } from '@/shell/registry/side-panels';

export default function HelloPanel({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-start gap-3 p-4">
      <p>{message}</p>
      <Button onClick={() => openSidePanel('example.hello', { message: 'Pushed another page: use Back to return' })}>Push another page</Button>
    </div>
  );
}
