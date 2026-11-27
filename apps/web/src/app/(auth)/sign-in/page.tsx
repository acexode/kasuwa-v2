import { Suspense } from 'react';
import { SignInForm } from '@/shell/auth/forms';

export const metadata = { title: 'Sign in' };

export default function Page() {
  return (
    <Suspense>
      <SignInForm />
    </Suspense>
  );
}
