import { redirect } from 'next/navigation';

/** The scripts moved out of Settings into the call centre; old links keep working. */
export default async function Page({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  redirect(`/${tenant}/scripts`);
}
