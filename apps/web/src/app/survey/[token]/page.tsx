import { SurveyResponsePage } from '@/features/surveys/survey-response-page';

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SurveyResponsePage token={token} />;
}
