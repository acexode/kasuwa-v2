'use client';

import { ChatView, type ChatViewProps } from './chat-view';

/** Side-panel page `ai.chat`. Props: an optional record to talk about, a thread to resume, a starting prompt. */
export default function AiPanel(props: ChatViewProps) {
  return (
    <div className="h-full">
      <ChatView {...props} />
    </div>
  );
}
