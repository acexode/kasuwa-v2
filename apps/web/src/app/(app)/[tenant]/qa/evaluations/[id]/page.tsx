import { EvaluationPage } from '@/features/qa/evaluation-form';

export default async function Page({ params }: { params: Promise<{ tenant: string; id: string }> }) {
  const { id } = await params;
  return <EvaluationPage id={id} />;
}
