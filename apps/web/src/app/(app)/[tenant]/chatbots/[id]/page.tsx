import { BotDesigner } from '@/features/chatbots/bot-designer';

export default async function Page({ params }: { params: Promise<{ tenant: string; id: string }> }) {
  const { id } = await params;
  return <BotDesigner id={id} />;
}
