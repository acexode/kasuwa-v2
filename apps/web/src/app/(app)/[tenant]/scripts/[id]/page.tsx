import { ScriptBuilderPage } from '@/features/scripting/script-builder';

export default async function Page({ params }: { params: Promise<{ tenant: string; id: string }> }) {
  const { id } = await params;
  return <ScriptBuilderPage id={id} />;
}
