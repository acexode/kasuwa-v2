export type CallRecord = {
  id: string; direction: 'INBOUND' | 'OUTBOUND'; status: string; fromNumber: string | null; toNumber: string | null; startedAt: string | null;
  durationSeconds: number | null; dispositionCode: string | null; dispositionLabel: string | null; agentId: string | null; recordingRef: string | null;
  legalHold: boolean; notes: string | null; personId: string | null;
};
export type HistoryRow = { id: string; direction: string; status: string; fromNumber: string | null; toNumber: string | null; startedAt: string | null; durationSeconds: number | null; dispositionCode: string | null; hasRecording: boolean };
export type DispositionNode = { id: string; code: string; label: string; wrapupSeconds: number; requiredFields: string[]; mapping: { target: string; field: string; value: unknown }[]; callback: boolean; externalCode: string | null; category: string | null; position: number; children: DispositionNode[] };
export type ScreenPop = {
  callId: string; direction: string; number: string | null;
  contact: { id: string; name: string; companyName: string | null; jobTitle: string | null; namePronunciation?: string | null } | null;
  recentInteractions: { name: string; happenedAt: string }[];
  openTickets: { id: string; subject: string; status: string }[];
  extras: { script?: { scriptId: string; versionId: string; name: string } | null } & Record<string, unknown>;
  resolvedInMs: number;
};
