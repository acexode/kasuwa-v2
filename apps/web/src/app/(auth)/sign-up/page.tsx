import { Suspense } from 'react';
import { SignUpForm } from '@/shell/auth/forms';

export const metadata = { title: 'Sign up' };

export default function Page() {
  return (
    <Suspense>
      <SignUpForm />
    </Suspense>
  );
}
