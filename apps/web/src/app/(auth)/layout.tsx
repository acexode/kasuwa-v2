import type { ReactNode } from 'react';
import { AuthFrame } from '@/shell/auth/auth-split';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <AuthFrame>{children}</AuthFrame>;
}
