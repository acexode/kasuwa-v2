import { redirect } from 'next/navigation';

// Wall displays live at /tv/... with no app chrome; keep old links working.
export default async function Page({ params }: { params: Promise<{ tenant: string; id: string }> }) {
  const { tenant, id } = await params;
  redirect(`/tv/${tenant}/wallboard/${id}`);
}
