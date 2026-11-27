import { WorkflowEditorPage } from '@/features/workflows/workflow-editor-page';

export default async function Page({ params }: { params: Promise<{ tenant: string; id: string }> }) {
  const { id } = await params;
  return <WorkflowEditorPage id={id} />;
}
