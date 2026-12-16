/** New email goes through the one campaign flow (lists, segments and event attendees); this builds the link into it. */
export function emailCampaignUrl(tenant: string, p: { segment?: string | null; event?: string | null; status?: string | null }): string {
  const q = new URLSearchParams();
  if (p.segment) q.set('segment', p.segment);
  if (p.event) {
    q.set('event', p.event);
    if (p.status) q.set('status', p.status);
  }
  const qs = q.toString();
  return `/${tenant}/campaigns/new${qs ? `?${qs}` : ''}`;
}
