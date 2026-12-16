import { Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { normalizeEmail } from '../mail-common/addresses';
import { annotateHtml, buildClickMap, type LinkStat } from './click-map';
import { tallyBy, type Tally } from './ua-parse';

/** Clicks this soon after the send are treated as security scanners pre-fetching links, not people. */
export const SCANNER_WINDOW_SECONDS = 5;

export const REPORT_NOTES = {
  opens: 'Open counts are estimates. Apple Mail Mail Privacy Protection downloads images for every message in the background, which counts as an open even if nobody read it, and Gmail and Yahoo fetch images through their own servers. Treat clicks as the reliable engagement signal.',
  geography: 'Location comes from the hosting edge (country, and city if it provides one). Opens through Apple, Gmail or Yahoo proxies show the proxy\'s location, not the reader\'s, so they are left out of the map. IP addresses are not stored.',
  bots: `Bot opens are recorded but not counted. Clicks within ${SCANNER_WINDOW_SECONDS} seconds of sending are treated as link scanners and are not counted either (shown separately).`,
} as const;

export type CampaignMetrics = {
  campaignId: string; name: string; subject: string; status: string; sentAt: string | null;
  recipients: number; sent: number; delivered: number; bounced: number; complained: number; unsubscribed: number; suppressed: number;
  humanOpens: number; appleMailOpens: number; botOpens: number; uniqueClickers: number; scannerClicks: number;
  rates: { deliveredPct: number | null; openPct: number | null; openPctExcludingApple: number | null; clickPct: number | null; clickToOpenPct: number | null; bouncePct: number | null; unsubscribePct: number | null; complaintPct: number | null };
};

const pct = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

type MetricsRow = { id: string; name: string; subject: string; status: string; sent_at: string | null; recipients: number; sent: number; delivered: number; bounced: number; complained: number; unsubscribed: number; suppressed: number; human_opens: number; apple_opens: number; bot_opens: number; clickers: number; scanner_clicks: number };

function toMetrics(r: MetricsRow): CampaignMetrics {
  // "Delivered" in the status column only advances when the provider confirms, so fall back to sent minus bounces.
  const delivered = Math.max(r.delivered, r.sent - r.bounced - r.complained);
  return {
    campaignId: r.id, name: r.name, subject: r.subject, status: r.status, sentAt: r.sent_at, recipients: r.recipients, sent: r.sent, delivered, bounced: r.bounced, complained: r.complained,
    unsubscribed: r.unsubscribed, suppressed: r.suppressed, humanOpens: r.human_opens, appleMailOpens: r.apple_opens, botOpens: r.bot_opens, uniqueClickers: r.clickers, scannerClicks: r.scanner_clicks,
    rates: {
      deliveredPct: pct(delivered, r.sent), openPct: pct(r.human_opens, delivered), openPctExcludingApple: pct(Math.max(0, r.human_opens - r.apple_opens), delivered),
      clickPct: pct(r.clickers, delivered), clickToOpenPct: pct(r.clickers, r.human_opens), bouncePct: pct(r.bounced, r.sent), unsubscribePct: pct(r.unsubscribed, delivered), complaintPct: pct(r.complained, delivered),
    },
  };
}

@Injectable()
export class CampaignReportsService {
  constructor(private readonly db: DbService) {}

  private async assertCampaign(ctx: RequestContext, id: string) {
    const c = await this.db.withTenantTx(ctx, (tx) => row<{ id: string; body_html: string; name: string }>(tx, sql`select id, body_html, name from message_campaign where id = ${id} and tenant_id = ${ctx.tenantId}`));
    if (!c) throw new NotFoundException('Campaign not found');
    return c;
  }

  /** Headline numbers for each campaign, in the order asked. Counts distinct recipients, never raw event rows, so reloading an email does not inflate anything. */
  async metrics(ctx: RequestContext, ids: string[]): Promise<CampaignMetrics[]> {
    if (!ids.length) return [];
    const r = await this.db.withTenantTx(ctx, (tx) =>
      rows<MetricsRow>(
        tx,
        sql`select c.id, c.name, c.subject, c.status, c.sent_at,
              count(d.id)::int recipients,
              count(d.id) filter (where d.status in ('sent', 'delivered', 'bounced', 'complained'))::int sent,
              count(d.id) filter (where d.status = 'delivered')::int delivered,
              count(d.id) filter (where d.status = 'bounced')::int bounced,
              count(d.id) filter (where d.status = 'complained')::int complained,
              count(d.id) filter (where d.unsubscribed_at is not null)::int unsubscribed,
              count(d.id) filter (where d.status = 'suppressed')::int suppressed,
              (select count(distinct e.delivery_id)::int from email_event e join campaign_delivery d2 on d2.id = e.delivery_id where d2.campaign_id = c.id and e.kind = 'open' and not e.is_bot) human_opens,
              (select count(distinct e.delivery_id)::int from email_event e join campaign_delivery d2 on d2.id = e.delivery_id where d2.campaign_id = c.id and e.kind = 'open' and not e.is_bot and e.is_apple_mpp
                 and not exists (select 1 from email_event e2 where e2.delivery_id = e.delivery_id and e2.kind = 'click' and not e2.is_bot
                   and not (d2.sent_at is not null and e2.created_at < d2.sent_at + make_interval(secs => ${SCANNER_WINDOW_SECONDS})))) apple_opens,
              (select count(distinct e.delivery_id)::int from email_event e join campaign_delivery d2 on d2.id = e.delivery_id where d2.campaign_id = c.id and e.kind = 'open' and e.is_bot) bot_opens,
              (select count(distinct e.delivery_id)::int from email_event e join campaign_delivery d2 on d2.id = e.delivery_id where d2.campaign_id = c.id and e.kind = 'click' and not e.is_bot
                 and not (d2.sent_at is not null and e.created_at < d2.sent_at + make_interval(secs => ${SCANNER_WINDOW_SECONDS}))) clickers,
              (select count(*)::int from email_event e join campaign_delivery d2 on d2.id = e.delivery_id where d2.campaign_id = c.id and e.kind = 'click' and not e.is_bot
                 and d2.sent_at is not null and e.created_at < d2.sent_at + make_interval(secs => ${SCANNER_WINDOW_SECONDS})) scanner_clicks
            from message_campaign c left join campaign_delivery d on d.campaign_id = c.id
            where c.tenant_id = ${ctx.tenantId} and c.id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)
            group by c.id`,
      ),
    );
    const byId = new Map(r.map((x) => [x.id, toMetrics(x)]));
    return ids.map((id) => byId.get(id)).filter((m): m is CampaignMetrics => !!m);
  }

  /** Side-by-side comparison of 2 to 6 campaigns. Also returns the best campaign per rate so the page can highlight it. */
  async compare(ctx: RequestContext, ids: string[]) {
    const unique = [...new Set(ids)];
    if (unique.length < 2 || unique.length > 6) throw badRequest('Choose between 2 and 6 campaigns to compare');
    const campaigns = await this.metrics(ctx, unique);
    if (campaigns.length !== unique.length) throw new NotFoundException('One of the campaigns was not found');
    const best = (key: keyof CampaignMetrics['rates'], lowerIsBetter = false) => {
      const v = campaigns.filter((c) => c.rates[key] !== null);
      if (!v.length) return null;
      return v.reduce((a, b) => ((lowerIsBetter ? b.rates[key]! < a.rates[key]! : b.rates[key]! > a.rates[key]!) ? b : a)).campaignId;
    };
    return { campaigns, best: { openPct: best('openPctExcludingApple'), clickPct: best('clickPct'), clickToOpenPct: best('clickToOpenPct'), bouncePct: best('bouncePct', true), unsubscribePct: best('unsubscribePct', true) }, notes: [REPORT_NOTES.opens] };
  }

  private linkStats(ctx: RequestContext, campaignId: string): Promise<(LinkStat & { botClicks: number; scannerClicks: number })[]> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await rows<{ url: string; clicks: number; uniq: number; bots: number; scanners: number }>(
        tx,
        sql`select l.target_url url,
              count(e.id) filter (where not e.is_bot and not (d.sent_at is not null and e.created_at < d.sent_at + make_interval(secs => ${SCANNER_WINDOW_SECONDS})))::int clicks,
              count(distinct e.delivery_id) filter (where not e.is_bot and not (d.sent_at is not null and e.created_at < d.sent_at + make_interval(secs => ${SCANNER_WINDOW_SECONDS})))::int uniq,
              count(e.id) filter (where e.is_bot)::int bots,
              count(e.id) filter (where not e.is_bot and d.sent_at is not null and e.created_at < d.sent_at + make_interval(secs => ${SCANNER_WINDOW_SECONDS}))::int scanners
            from short_link l join campaign_delivery d on d.id = l.delivery_id
            left join email_event e on e.link_code = l.code and e.kind = 'click'
            where l.tenant_id = ${ctx.tenantId} and d.campaign_id = ${campaignId} and l.target_url <> ''
            group by l.target_url`,
      );
      return r.map((x) => ({ url: x.url, clicks: x.clicks, uniqueClickers: x.uniq, botClicks: x.bots, scannerClicks: x.scanners }));
    });
  }

  /** Per-link report and click map: every link in the mail in document order with its clicks, plus the annotated HTML for the preview. */
  async links(ctx: RequestContext, campaignId: string) {
    const c = await this.assertCampaign(ctx, campaignId);
    const stats = await this.linkStats(ctx, campaignId);
    const [m] = await this.metrics(ctx, [campaignId]);
    const delivered = m?.delivered ?? 0;
    const clickers = m?.uniqueClickers ?? 0;
    const map = buildClickMap(c.body_html, stats, delivered, clickers);
    return {
      campaignId, delivered, uniqueClickers: clickers, links: map,
      filtered: { botClicks: stats.reduce((a, s) => a + s.botClicks, 0), scannerClicks: stats.reduce((a, s) => a + s.scannerClicks, 0) },
      annotatedHtml: annotateHtml(c.body_html, map), notes: [REPORT_NOTES.bots],
    };
  }

  /** Countries and cities of human opens and clicks. Proxy opens (Apple, Gmail, Yahoo) are excluded because their location is the provider's. */
  async geography(ctx: RequestContext, campaignId: string) {
    await this.assertCampaign(ctx, campaignId);
    return this.db.withTenantTx(ctx, async (tx) => {
      const ev = sql`from email_event e join campaign_delivery d on d.id = e.delivery_id where d.campaign_id = ${campaignId} and d.tenant_id = ${ctx.tenantId} and e.kind in ('open', 'click') and not e.is_bot`;
      const countries = await rows<{ country: string | null; opens: number; clickers: number }>(
        tx,
        sql`select e.country, count(distinct e.delivery_id) filter (where e.kind = 'open')::int opens, count(distinct e.delivery_id) filter (where e.kind = 'click')::int clickers
            ${ev} and not e.is_apple_mpp and e.user_agent !~* 'GoogleImageProxy|YahooMailProxy' group by e.country order by 2 desc, 3 desc limit 200`,
      );
      const cities = await rows<{ country: string | null; city: string; opens: number }>(
        tx,
        sql`select e.country, e.city, count(distinct e.delivery_id)::int opens ${ev} and e.kind = 'open' and e.city is not null and not e.is_apple_mpp and e.user_agent !~* 'GoogleImageProxy|YahooMailProxy'
            group by e.country, e.city order by 3 desc limit 50`,
      );
      const excluded = await row<{ n: number }>(tx, sql`select count(distinct e.delivery_id)::int n ${ev} and e.kind = 'open' and (e.is_apple_mpp or e.user_agent ~* 'GoogleImageProxy|YahooMailProxy')`);
      const known = countries.filter((c) => c.country);
      return {
        campaignId,
        countries: known.map((c) => ({ country: c.country!, opens: c.opens, clickers: c.clickers })),
        unknownLocation: countries.filter((c) => !c.country).reduce((a, c) => a + c.opens, 0),
        cities: cities.map((c) => ({ country: c.country, city: c.city, opens: c.opens })),
        excludedProxyOpens: excluded?.n ?? 0,
        locationAvailable: known.length > 0,
        notes: [REPORT_NOTES.geography, REPORT_NOTES.opens],
      };
    });
  }

  /** Device, OS and email client of human opens, parsed from the stored user agent (works on events recorded before this report existed). */
  async devices(ctx: RequestContext, campaignId: string) {
    await this.assertCampaign(ctx, campaignId);
    const ua = await this.db.withTenantTx(ctx, (tx) =>
      rows<{ ua: string | null; n: number }>(
        tx,
        sql`select e.user_agent ua, count(distinct e.delivery_id)::int n from email_event e join campaign_delivery d on d.id = e.delivery_id
            where d.campaign_id = ${campaignId} and d.tenant_id = ${ctx.tenantId} and e.kind = 'open' and not e.is_bot group by e.user_agent`,
      ),
    );
    // A delivery opened from two user agents is counted once per agent: the split is of opens, not of people.
    return {
      campaignId, totalOpens: ua.reduce((a, r) => a + r.n, 0),
      deviceTypes: tallyBy(ua, (p) => p.deviceType), operatingSystems: tallyBy(ua, (p) => p.os), emailClients: tallyBy(ua, (p) => p.client) as Tally[],
      notes: [REPORT_NOTES.opens],
    };
  }

  /** Why people left: bounce categories, unsubscribe and complaint counts. Reasons are shown when the source recorded one, otherwise "Not given". */
  async reasons(ctx: RequestContext, campaignId: string) {
    await this.assertCampaign(ctx, campaignId);
    return this.db.withTenantTx(ctx, async (tx) => {
      const events = await rows<{ kind: string; kindDetail: string; n: number }>(
        tx,
        sql`select e.kind, coalesce(nullif(e.reason, ''), case when e.kind = 'bounce' then case e.detail->>'permanent' when 'true' then 'Hard bounce (no reason given)' when 'false' then 'Soft bounce (no reason given)' else 'Bounce (type not given)' end else 'Not given' end) as "kindDetail",
              count(distinct e.delivery_id)::int n
            from email_event e join campaign_delivery d on d.id = e.delivery_id
            where d.campaign_id = ${campaignId} and d.tenant_id = ${ctx.tenantId} and e.kind in ('bounce', 'unsubscribe', 'complaint') group by 1, 2 order by 3 desc`,
      );
      const totals = await row<{ bounced: number; unsub: number; complained: number; topic: number }>(
        tx,
        sql`select count(*) filter (where status = 'bounced')::int bounced, count(*) filter (where unsubscribed_at is not null)::int unsub, count(*) filter (where status = 'complained')::int complained,
              (select count(*)::int from email_event where tenant_id = ${ctx.tenantId} and kind = 'unsubscribe' and delivery_id in (select id from campaign_delivery where campaign_id = ${campaignId}) and detail->>'topicId' is not null) topic
            from campaign_delivery where campaign_id = ${campaignId} and tenant_id = ${ctx.tenantId}`,
      );
      const group = (k: string) => events.filter((e) => e.kind === k).map((e) => ({ reason: e.kindDetail, count: e.n }));
      return {
        campaignId, bounced: totals?.bounced ?? 0, unsubscribed: totals?.unsub ?? 0, complained: totals?.complained ?? 0, unsubscribedFromTopicOnly: totals?.topic ?? 0,
        bounceReasons: group('bounce'), unsubscribeReasons: group('unsubscribe'), complaintReasons: group('complaint'),
        notes: ['Reasons appear only when the sending provider or the unsubscribe page recorded one; otherwise they are grouped as "Not given".'],
      };
    });
  }

  /** Everything the campaign report page needs in one call. */
  async overview(ctx: RequestContext, campaignId: string) {
    await this.assertCampaign(ctx, campaignId);
    const [metrics, links, geography, devices, reasons] = await Promise.all([
      this.metrics(ctx, [campaignId]).then((m) => m[0]!), this.links(ctx, campaignId), this.geography(ctx, campaignId), this.devices(ctx, campaignId), this.reasons(ctx, campaignId),
    ]);
    return { metrics, links, geography, devices, reasons, notes: [REPORT_NOTES.opens, REPORT_NOTES.bots] };
  }

  /** One person's campaign history across all campaigns: what they were sent, opened, clicked, and whether they are suppressed. */
  async contactHistory(ctx: RequestContext, q: { personId?: string; email?: string }) {
    if (!q.personId && !q.email) throw badRequest('Give personId or email');
    return this.db.withTenantTx(ctx, async (tx) => {
      let email = q.email ? normalizeEmail(q.email) : null;
      const personId = q.personId ?? null;
      if (personId && !email) email = (await row<{ e: string | null }>(tx, sql`select lower(emails->>'primaryEmail') e from person where id = ${personId} and tenant_id = ${ctx.tenantId}`))?.e ?? null;
      if (!email) return { email: null, personId, summary: null, suppression: null, campaigns: [] };
      const deliveries = await rows<{ id: string; campaign_id: string; name: string; subject: string; status: string; sent_at: string | null; opened_at: string | null; clicked_at: string | null; unsubscribed_at: string | null }>(
        tx,
        sql`select d.id, d.campaign_id, c.name, c.subject, d.status, d.sent_at, d.opened_at, d.clicked_at, d.unsubscribed_at
            from campaign_delivery d join message_campaign c on c.id = d.campaign_id
            where d.tenant_id = ${ctx.tenantId} and (d.email = ${email} ${personId ? sql`or d.person_id = ${personId}` : sql``}) order by coalesce(d.sent_at, c.created_at) desc limit 200`,
      );
      const ids = deliveries.map((d) => d.id);
      const events = ids.length
        ? await rows<{ delivery_id: string; kind: string; at: string; url: string | null; is_bot: boolean; country: string | null; ua: string | null }>(
            tx,
            sql`select delivery_id, kind, created_at at, detail->>'target' url, is_bot, country, user_agent ua from email_event
                where tenant_id = ${ctx.tenantId} and delivery_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid) and kind in ('open', 'click', 'bounce', 'unsubscribe', 'complaint') order by created_at`,
          )
        : [];
      const sup = await row<{ reason: string; created_at: string; source: string | null }>(tx, sql`select reason, created_at, source from email_suppression where tenant_id = ${ctx.tenantId} and email = ${email}`);
      const byDelivery = new Map<string, typeof events>();
      for (const e of events) byDelivery.set(e.delivery_id, [...(byDelivery.get(e.delivery_id) ?? []), e]);
      const campaigns = deliveries.map((d) => ({
        campaignId: d.campaign_id, name: d.name, subject: d.subject, status: d.status, sentAt: d.sent_at, openedAt: d.opened_at, clickedAt: d.clicked_at, unsubscribedAt: d.unsubscribed_at,
        events: (byDelivery.get(d.id) ?? []).map((e) => ({ kind: e.kind, at: e.at, url: e.url, bot: e.is_bot, country: e.country, device: tallyBy([{ ua: e.ua, n: 1 }], (p) => p.deviceType)[0]!.key })),
      }));
      const sent = deliveries.filter((d) => ['sent', 'delivered', 'bounced', 'complained'].includes(d.status)).length;
      const cutoff = Date.now() - 90 * 86400_000;
      const recent = (k: 'opened_at' | 'clicked_at') => deliveries.filter((d) => d[k] && new Date(d[k]!).getTime() >= cutoff).length;
      return {
        email, personId,
        summary: { sent, opened: deliveries.filter((d) => d.opened_at).length, clicked: deliveries.filter((d) => d.clicked_at).length, unsubscribed: deliveries.filter((d) => d.unsubscribed_at).length, openedLast90Days: recent('opened_at'), clickedLast90Days: recent('clicked_at'), lastEngagedAt: deliveries.map((d) => d.clicked_at ?? d.opened_at).filter(Boolean).sort().pop() ?? null },
        suppression: sup ? { reason: sup.reason, since: sup.created_at, source: sup.source } : null,
        campaigns,
      };
    });
  }
}
