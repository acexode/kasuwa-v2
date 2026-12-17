import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

export type Rates = { deliveredPct: number | null; openPct: number | null; openPctExcludingApple: number | null; clickPct: number | null; clickToOpenPct: number | null; bouncePct: number | null; unsubscribePct: number | null; complaintPct: number | null };
export type Metrics = {
  campaignId: string; name: string; subject: string; status: string; sentAt: string | null; recipients: number; sent: number; delivered: number; bounced: number; complained: number;
  unsubscribed: number; suppressed: number; humanOpens: number; appleMailOpens: number; botOpens: number; uniqueClickers: number; scannerClicks: number; rates: Rates;
};
export type MapLink = { position: number; url: string; clicks: number; uniqueClickers: number; clickRatePct: number | null; shareOfClickersPct: number | null };
export type Tally = { key: string; count: number };
export type Overview = {
  metrics: Metrics;
  links: { links: MapLink[]; annotatedHtml: string; filtered: { botClicks: number; scannerClicks: number }; delivered: number; uniqueClickers: number };
  geography: { countries: { country: string; opens: number; clickers: number }[]; cities: { country: string | null; city: string; opens: number }[]; unknownLocation: number; excludedProxyOpens: number; locationAvailable: boolean; notes: string[] };
  devices: { totalOpens: number; deviceTypes: Tally[]; operatingSystems: Tally[]; emailClients: Tally[] };
  reasons: { bounced: number; unsubscribed: number; complained: number; bounceReasons: { reason: string; count: number }[]; unsubscribeReasons: { reason: string; count: number }[]; complaintReasons: { reason: string; count: number }[]; notes: string[] };
  notes: string[];
};
export type Comparison = { campaigns: Metrics[]; best: Record<string, string | null>; notes: string[] };
export type ContactHistory = {
  email: string | null; personId: string | null;
  summary: { sent: number; opened: number; clicked: number; unsubscribed: number; openedLast90Days: number; clickedLast90Days: number; lastEngagedAt: string | null } | null;
  suppression: { reason: string; since: string; source: string | null } | null;
  campaigns: { campaignId: string; name: string; subject: string; status: string; sentAt: string | null; events: { kind: string; at: string; url: string | null; bot: boolean; country: string | null; device: string }[] }[];
};

const get = <T,>(path: string, query?: Record<string, string>) => api.get<{ data: T }>(path, { query }).then((r) => r.data);

export const useOverview = (id: string) => useQuery({ queryKey: qk(getTenant(), 'campaign-reports', id), queryFn: () => get<Overview>(`/campaign-reports/${id}`) });
export const useComparison = (ids: string[]) => useQuery({ queryKey: qk(getTenant(), 'campaign-reports', 'compare', ...ids), enabled: ids.length >= 2, queryFn: () => get<Comparison>('/campaign-reports/compare', { ids: ids.join(',') }) });
export const useContactHistory = (email: string) => useQuery({ queryKey: qk(getTenant(), 'campaign-reports', 'contact', email), enabled: email.includes('@'), queryFn: () => get<ContactHistory>('/campaign-reports/contact', { email }) });
export const useCampaignList = () => useQuery({ queryKey: qk(getTenant(), 'campaign-reports', 'list'), queryFn: () => get<{ id: string; name: string; subject: string; status: string; sent_at: string | null }[]>('/campaigns') });

export const fmtPct = (n: number | null) => (n === null ? '–' : `${n}%`);
