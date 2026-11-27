import { Suspense } from 'react';
import { CreateWorkspaceForm } from '@/shell/auth/forms';

export const metadata = { title: 'Create workspace' };

export default function Page() {
  return (
    <Suspense>
      <CreateWorkspaceForm />
    </Suspense>
  );
}
