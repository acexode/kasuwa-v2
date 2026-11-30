import { redirect } from 'next/navigation';

export default async function Page({ params }: { params: Promise<{ tenant: string; id: string }> }) {
  const { tenant, id } = await params;
  redirect(`/${tenant}/scripts/${id}`);
}
