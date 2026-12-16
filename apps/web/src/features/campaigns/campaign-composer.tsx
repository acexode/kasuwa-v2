'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Button, Card, DateTimePicker, Dialog, Field, Input, Select, SegmentedControl, Skeleton, Switch, Tabs, Textarea } from '@kasuwa/ui';
import { emptyDesign, htmlToText, renderDesign, starterTemplate, type Block, type Design, type UtmSettings } from '@kasuwa/shared';
import { useList } from '@/features/email/hooks';
import { useMk, useRecords } from '@/features/marketing/hooks';
import { useViews } from '@/features/views/data';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { AUDIENCE_OBJECT, listFromView } from './campaign-editor';
import { EmailDesigner, type SavedBlock } from './designer/email-designer';
import { isEmptyDesign } from './designer/model';
import { SaveTemplateDialog, TemplateGallery, type LoadedTemplate } from './designer/template-gallery';
import { PreviewPane } from './preview-pane';
import { SpamPanel } from './spam-panel';

type Content = { mode: 'design'; design: Design } | { mode: 'code'; html: string };
type Source = 'list' | 'segment' | 'event' | 'view';
type EventStatus = 'registered' | 'confirmed' | 'checked_in' | 'no_show';
type Saved = {
  id: string; name: string; subject: string; body_html: string; design: Design | null; preheader: string | null; plain_text: string | null; utm: UtmSettings | null;
  from_email: string; from_name: string | null; reply_to: string | null; topic_id: string | null; list_id: string | null; segment_id: string | null;
  event_audience: { eventId: string; status: EventStatus } | null; status: string; parent_campaign_id?: string | null; resend_kind?: 'non_openers' | null;
};
type AbVariable = 'subject' | 'preheader' | 'from_name';

const EVENT_STATUSES: EventStatus[] = ['registered', 'confirmed', 'checked_in', 'no_show'];
const DEFAULT_UTM: UtmSettings = { enabled: false, source: 'kasuwa', medium: 'email', campaign: '' };
const blank = (): Design => starterTemplate('blank')?.design ?? emptyDesign();

/** The one place an email campaign is written, targeted, checked and sent (lists, segments, event attendees and saved views). */
export function CampaignComposerPage({ id }: { id?: string }) {
  const t = useTranslations('emailComposer');
  const router = useRouter();
  const search = useSearchParams();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const tenant = getTenant();

  const lists = useList<{ id: string; name: string; members: number }>('/campaigns/lists');
  const topics = useList<{ id: string; name: string }>('/campaigns/topics');
  const segments = useRecords<{ name: string; objectType: string; memberCount: number }>('segment');
  const events = useRecords<{ name: string }>('marketingEvent');
  const views = useViews(AUDIENCE_OBJECT);
  const mkSettings = useMk<{ defaultFromEmail: string | null; defaultFromName?: string | null }>('/marketing/settings');
  const savedBlocks = useQuery({ queryKey: qk(tenant, 'email-design', 'blocks'), queryFn: async () => (await api.get<{ data: { id: string; name: string; block: Block }[] }>('/email-design/blocks')).data });
  const saved = useQuery({ queryKey: qk(tenant, 'campaign', id ?? 'new'), enabled: !!id, queryFn: async () => (await api.get<{ data: Saved }>(`/campaigns/${id}`)).data });

  const [cid, setCid] = useState<string | undefined>(id);
  const [loaded, setLoaded] = useState(!id);
  const [tab, setTab] = useState(search.get('step') ?? 'setup');
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [preheader, setPreheader] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [fromName, setFromName] = useState('');
  const [topicId, setTopicId] = useState('');
  const [utm, setUtm] = useState<UtmSettings>(DEFAULT_UTM);
  const [source, setSource] = useState<Source>(search.get('event') ? 'event' : search.get('segment') ? 'segment' : 'list');
  const [listId, setListId] = useState('');
  const [segmentId, setSegmentId] = useState(search.get('segment') ?? '');
  const [eventId, setEventId] = useState(search.get('event') ?? '');
  const [eventStatus, setEventStatus] = useState<EventStatus>((EVENT_STATUSES as string[]).includes(search.get('status') ?? '') ? (search.get('status') as EventStatus) : 'registered');
  const [viewId, setViewId] = useState('');
  const [content, setContent] = useState<Content>(() => ({ mode: 'design', design: starterTemplate(search.get('template') ?? '')?.design ?? blank() }));
  const [ownText, setOwnText] = useState(false);
  const [plainText, setPlainText] = useState('');
  const [gallery, setGallery] = useState(false);
  const [saveTpl, setSaveTpl] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importHtml, setImportHtml] = useState('');
  const [importNote, setImportNote] = useState<string | null>(null);
  const [saveBlock, setSaveBlock] = useState<Block | null>(null);
  const [blockName, setBlockName] = useState('');
  const [abOn, setAbOn] = useState(false);
  const [abVar, setAbVar] = useState<AbVariable>('subject');
  const [abValues, setAbValues] = useState<string[]>(['', '']);
  const [abPercent, setAbPercent] = useState(20);
  const [abMetric, setAbMetric] = useState<'open' | 'click'>('open');
  const [abHours, setAbHours] = useState(4);
  const [when, setWhen] = useState<'now' | 'at'>('now');
  const [at, setAt] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'send' | 'test' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const defaulted = useRef(false);

  // Existing draft: fill the form once.
  useEffect(() => {
    const c = saved.data;
    if (!c || loaded) return;
    setName(c.name); setSubject(c.subject); setPreheader(c.preheader ?? ''); setFromEmail(c.from_email); setFromName(c.from_name ?? ''); setTopicId(c.topic_id ?? '');
    setUtm(c.utm ?? DEFAULT_UTM);
    if (c.segment_id) { setSource('segment'); setSegmentId(c.segment_id); }
    else if (c.event_audience) { setSource('event'); setEventId(c.event_audience.eventId); setEventStatus(c.event_audience.status); }
    else { setSource('list'); setListId(c.list_id ?? ''); }
    setContent(c.design ? { mode: 'design', design: c.design } : { mode: 'code', html: c.body_html });
    if (c.plain_text) { setOwnText(true); setPlainText(c.plain_text); }
    setLoaded(true);
  }, [saved.data, loaded]);

  // A new campaign starts from the workspace's default sender.
  useEffect(() => {
    const d = mkSettings.data?.defaultFromEmail;
    if (defaulted.current || !loaded || !d || id) return;
    defaulted.current = true;
    if (!fromEmail) setFromEmail(d);
    if (!fromName && mkSettings.data?.defaultFromName) setFromName(mkSettings.data.defaultFromName);
  }, [mkSettings.data, loaded, id, fromEmail, fromName]);

  const design = content.mode === 'design' ? content.design : null;
  const html = useMemo(() => (content.mode === 'design' ? renderDesign(content.design) : content.html), [content]);
  const autoText = useMemo(() => htmlToText(html), [html]);
  const segmentOptions = (segments.data ?? []).filter((s) => s.objectType === 'person' || !s.objectType).map((s) => ({ id: s.id, name: s.name }));
  const contentBody = design ? { design } : { bodyHtml: html };
  const hasBody = design ? !isEmptyDesign(design) : html.trim().length > 0;
  // A resend draft's audience is fixed by the campaign it follows up: whoever got that one and never opened it.
  const isResend = !!saved.data?.parent_campaign_id;
  const audienceReady = isResend || (source === 'list' ? !!listId : source === 'segment' ? !!segmentId : source === 'event' ? !!eventId : !!viewId);
  const setupReady = !!name.trim() && !!subject.trim() && !!fromEmail.trim();
  const ready = setupReady && audienceReady && hasBody;
  const abReady = !abOn || (abValues.length >= 2 && abValues.every((v) => v.trim()) && abPercent >= 1);
  const status = saved.data?.status;
  const locked = !!status && status !== 'draft';

  const payload = (listIdOverride?: string) => ({
    name: name.trim(), subject: subject.trim(), preheader: preheader.trim() || null, fromEmail: fromEmail.trim(), ...(fromName.trim() ? { fromName: fromName.trim() } : {}),
    topicId: topicId || undefined, utm, plainText: ownText ? plainText : null,
    ...(isResend ? {} : {
      listId: source === 'segment' || source === 'event' ? null : (listIdOverride ?? listId) || null,
      segmentId: source === 'segment' ? segmentId : null,
      eventAudience: source === 'event' ? { eventId, status: eventStatus } : null,
    }),
    ...contentBody,
  });

  /** Creates the draft, or saves changes to it. Returns its id. */
  const save = async (): Promise<string> => {
    let listIdOverride: string | undefined;
    if (source === 'view') {
      const view = views.data?.find((v) => v.id === viewId);
      if (!view) throw new Error(t('audience.pickView'));
      const made = await listFromView(`${name} · ${view.name}`, view.filter);
      listIdOverride = made.listId;
      setNote(t('audience.fromView', { count: made.count, view: view.name }));
    }
    const body = payload(listIdOverride);
    if (listIdOverride) { setSource('list'); setListId(listIdOverride); }
    if (cid) { await api.patch(`/campaigns/${cid}`, body); void qc.invalidateQueries({ queryKey: qk(tenant, 'campaign', cid) }); return cid; }
    const r = (await api.post<{ data: { id: string } }>('/campaigns', body)).data;
    setCid(r.id);
    // Swap the address without navigating, so the page keeps its tab and unsaved edits.
    window.history.replaceState(window.history.state, '', `/${tenant}/campaigns/${r.id}`);
    return r.id;
  };

  const run = async (kind: 'save' | 'send' | 'test', fn: () => Promise<void>) => {
    setBusy(kind);
    try { await fn(); } catch (e) { notify.error(e); } finally { setBusy(null); }
  };

  const onSave = () => run('save', async () => { await save(); notify.success(t('saved')); });

  const onTest = () => run('test', async () => {
    const r = (await api.post<{ data: { to: string } }>('/campaigns/test-send', { subject: subject.trim(), preheader: preheader.trim() || null, plainText: ownText ? plainText : null, utm, name, fromEmail: fromEmail.trim(), ...(fromName.trim() ? { fromName: fromName.trim() } : {}), ...contentBody })).data;
    notify.success(t('review.testSent', { to: r.to }));
  });

  const onSend = () => run('send', async () => {
    const later = when === 'at' && !abOn;
    const ok = await confirm({ title: t('review.confirmTitle'), description: when === 'now' || abOn ? t('review.confirmNow') : t('review.confirmLater'), confirmLabel: later ? t('review.schedule') : t('review.confirmAction') });
    if (!ok) return;
    const campaignId = await save();
    if (abOn) {
      const n = abValues.length;
      const base = Math.floor(100 / n);
      const field = { subject: 'subject', preheader: 'preheader', from_name: 'fromName' }[abVar];
      await api.put(`/marketing/campaigns/${campaignId}/ab-test`, {
        variable: abVar, testPercent: abPercent, winnerMetric: abMetric, winnerAfterHours: abHours,
        variants: abValues.map((v, i) => ({ label: String.fromCharCode(65 + i), percent: i === 0 ? 100 - base * (n - 1) : base, [field]: v.trim() })),
      });
      await api.post(`/marketing/campaigns/${campaignId}/ab-test/start`, {});
    } else {
      await api.post(`/campaigns/${campaignId}/schedule`, when === 'at' && at ? { at } : {});
    }
    notify.success(t(later ? 'review.scheduled' : 'review.sending'));
    router.push(`/${tenant}/campaigns`);
  });

  const pickTemplate = async (tpl: LoadedTemplate) => {
    if (hasBody && !(await confirm({ title: t('gallery.replaceTitle'), description: t('gallery.replaceBody'), confirmLabel: t('gallery.replace') }))) return;
    setContent(tpl.design ? { mode: 'design', design: tpl.design } : { mode: 'code', html: tpl.bodyHtml });
    if (tpl.subject && !subject.trim()) setSubject(tpl.subject);
    if (tpl.preheader && !preheader.trim()) setPreheader(tpl.preheader);
  };

  const toCode = async () => {
    if (!design) return;
    if (!(await confirm({ title: t('code.toCodeTitle'), description: t('code.toCodeBody'), confirmLabel: t('code.toCode') }))) return;
    setContent({ mode: 'code', html });
  };
  const doImport = async () => {
    try {
      const r = (await api.post<{ data: { html: string; removed: string[] } }>('/email-design/import', { html: importHtml })).data;
      setContent({ mode: 'code', html: r.html });
      setImportNote(r.removed.length ? t('code.removed', { what: r.removed.join(', ') }) : null);
      setImportOpen(false);
      setImportHtml('');
    } catch (e) { notify.error(e); }
  };
  const doSaveBlock = async () => {
    if (!saveBlock) return;
    try {
      await api.post('/email-design/blocks', { name: blockName.trim(), block: saveBlock });
      await savedBlocks.refetch();
      setSaveBlock(null);
      setBlockName('');
    } catch (e) { notify.error(e); }
  };
  const deleteBlock = async (bid: string) => {
    try { await api.delete(`/email-design/blocks/${bid}`); await savedBlocks.refetch(); } catch (e) { notify.error(e); }
  };

  if (id && !loaded) return <div className="mx-auto max-w-6xl p-6"><Skeleton className="h-40" /></div>;
  if (locked) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-3 p-6">
        <Banner tone="info">{t('locked', { status: t(`status.${status}`) })}</Banner>
        <div><Button onClick={() => router.push(`/${tenant}/campaigns`)}>{t('back')}</Button></div>
      </div>
    );
  }

  const previewInput = { subject, preheader, design: design ?? null, bodyHtml: design ? '' : html, plainText: ownText ? plainText : '', utm, name };
  const eventName = (events.data ?? []).find((e) => e.id === eventId)?.name;
  const segName = segmentOptions.find((s) => s.id === segmentId)?.name;
  const audienceSummary = source === 'list' ? lists.data?.find((l) => l.id === listId)?.name : source === 'segment' ? segName : source === 'event' ? eventName : views.data?.find((v) => v.id === viewId)?.name;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-semibold">{name.trim() || t('untitled')}</h1>
        <Button loading={busy === 'save'} disabled={!name.trim() || !subject.trim() || !hasBody || !fromEmail.trim() || !audienceReady} onClick={() => void onSave()}>{t('saveDraft')}</Button>
      </div>

      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          {
            value: 'setup', label: t('tabs.setup'), content: (
              <Card className="flex flex-col gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t('setup.name')}>{(i) => <Input id={i} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
                  <Field label={t('setup.topic')}>{(i) => <Select id={i} value={topicId} placeholder={t('setup.noTopic')} onValueChange={setTopicId} options={[{ value: '', label: t('setup.noTopic') }, ...(topics.data ?? []).map((x) => ({ value: x.id, label: x.name }))]} />}</Field>
                  <Field label={t('setup.subject')} hint={t('setup.mergeHint')}>{(i) => <Input id={i} value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
                  <Field label={t('setup.preheader')} hint={t('setup.preheaderHint', { n: preheader.length })}>{(i) => <Input id={i} value={preheader} maxLength={200} onChange={(e) => setPreheader(e.target.value)} />}</Field>
                  <Field label={t('setup.fromEmail')}>{(i) => <Input id={i} type="email" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} />}</Field>
                  <Field label={t('setup.fromName')}>{(i) => <Input id={i} value={fromName} onChange={(e) => setFromName(e.target.value)} />}</Field>
                </div>
                <div className="flex flex-col gap-2 rounded border border-border p-3">
                  <Switch label={t('utm.enable')} checked={utm.enabled} onCheckedChange={(v) => setUtm({ ...utm, enabled: v })} />
                  <p className="text-sm text-fg-muted">{t('utm.hint')}</p>
                  {utm.enabled ? (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label={t('utm.source')}>{(i) => <Input id={i} value={utm.source} onChange={(e) => setUtm({ ...utm, source: e.target.value })} />}</Field>
                      <Field label={t('utm.medium')}>{(i) => <Input id={i} value={utm.medium} onChange={(e) => setUtm({ ...utm, medium: e.target.value })} />}</Field>
                      <Field label={t('utm.campaign')} hint={t('utm.campaignHint')}>{(i) => <Input id={i} value={utm.campaign} placeholder={name} onChange={(e) => setUtm({ ...utm, campaign: e.target.value })} />}</Field>
                    </div>
                  ) : null}
                </div>
                <div><Button variant="primary" onClick={() => setTab('audience')}>{t('next')}</Button></div>
              </Card>
            ),
          },
          {
            value: 'audience', label: t('tabs.audience'), content: (
              <Card className="flex flex-col gap-3">
                {isResend ? <Banner tone="info">{t('audience.resend')}</Banner> : <>
                <SegmentedControl aria-label={t('audience.source')} value={source} onValueChange={(v) => setSource(v as Source)} options={[{ value: 'list', label: t('audience.list') }, { value: 'segment', label: t('audience.segment') }, { value: 'event', label: t('audience.event') }, { value: 'view', label: t('audience.view') }]} />
                {source === 'list' ? <Field label={t('audience.list')}>{(i) => <Select id={i} value={listId} placeholder={t('audience.pickList')} onValueChange={setListId} options={(lists.data ?? []).map((l) => ({ value: l.id, label: `${l.name} (${l.members})` }))} />}</Field> : null}
                {source === 'segment' ? <Field label={t('audience.segment')} hint={t('audience.segmentHint')}>{(i) => <Select id={i} value={segmentId} placeholder={t('audience.pickSegment')} onValueChange={setSegmentId} options={(segments.data ?? []).map((s) => ({ value: s.id, label: `${s.name} (${s.memberCount ?? 0})` }))} />}</Field> : null}
                {source === 'event' ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t('audience.event')}>{(i) => <Select id={i} value={eventId} placeholder={t('audience.pickEvent')} onValueChange={setEventId} options={(events.data ?? []).map((e) => ({ value: e.id, label: e.name }))} />}</Field>
                    <Field label={t('audience.eventStatus')}>{(i) => <Select id={i} value={eventStatus} onValueChange={(v) => setEventStatus(v as EventStatus)} options={EVENT_STATUSES.map((s) => ({ value: s, label: t(`audience.statuses.${s}`) }))} />}</Field>
                  </div>
                ) : null}
                {source === 'view' ? <Field label={t('audience.view')} hint={t('audience.viewHint')}>{(i) => <Select id={i} value={viewId} placeholder={t('audience.pickView')} onValueChange={setViewId} options={(views.data ?? []).map((v) => ({ value: v.id, label: v.name }))} />}</Field> : null}
                <p className="text-sm text-fg-muted">{source === 'list' || source === 'view' ? t('audience.listNote') : t('audience.rulesNote')}</p>
                </>}
                <div><Button variant="primary" onClick={() => setTab('design')}>{t('next')}</Button></div>
              </Card>
            ),
          },
          {
            value: 'design', label: t('tabs.design'), content: (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={() => setGallery(true)}>{t('gallery.open')}</Button>
                  <Button size="sm" disabled={!hasBody} onClick={() => setSaveTpl(true)}>{t('gallery.saveAs')}</Button>
                  <Button size="sm" onClick={() => setImportOpen(true)}>{t('code.import')}</Button>
                  {design ? <Button size="sm" onClick={() => void toCode()}>{t('code.edit')}</Button> : null}
                </div>
                {!design ? <Banner tone="info">{t('code.modeNote')}</Banner> : null}
                {importNote ? <Banner tone="warning">{importNote}</Banner> : null}
                {design ? (
                  <Tabs
                    defaultValue="visual"
                    items={[
                      {
                        value: 'visual', label: t('design.visual'), content: (
                          <EmailDesigner
                            design={design}
                            onChange={(d) => setContent({ mode: 'design', design: d })}
                            savedBlocks={(savedBlocks.data ?? []) as SavedBlock[]}
                            segments={segmentOptions}
                            onSaveBlock={(b) => { setSaveBlock(b); setBlockName(''); }}
                            onDeleteSavedBlock={(bid) => void deleteBlock(bid)}
                          />
                        ),
                      },
                      { value: 'html', label: t('design.html'), content: <Field label={t('design.htmlReadOnly')} hint={t('design.htmlHint')}>{(i) => <Textarea id={i} rows={18} readOnly className="font-mono text-xs" value={html} />}</Field> },
                    ]}
                  />
                ) : (
                  <Field label={t('code.label')} hint={t('code.hint')}>{(i) => <Textarea id={i} rows={22} className="font-mono text-xs" value={content.mode === 'code' ? content.html : ''} onChange={(e) => setContent({ mode: 'code', html: e.target.value })} />}</Field>
                )}
                <Card className="flex flex-col gap-2">
                  <Switch label={t('text.own')} checked={ownText} onCheckedChange={(v) => { setOwnText(v); if (v && !plainText) setPlainText(autoText); }} />
                  <p className="text-sm text-fg-muted">{ownText ? t('text.ownHint') : t('text.autoHint')}</p>
                  <Textarea aria-label={t('text.label')} rows={8} className="font-mono text-xs" readOnly={!ownText} value={ownText ? plainText : autoText} onChange={(e) => setPlainText(e.target.value)} />
                </Card>
                <div><Button variant="primary" onClick={() => setTab('review')}>{t('next')}</Button></div>
              </div>
            ),
          },
          {
            value: 'review', label: t('tabs.review'), content: tab === 'review' ? (
              <div className="flex flex-col gap-4">
                <Card className="flex flex-col gap-1">
                  <h2 className="text-md font-semibold">{t('review.summary')}</h2>
                  <dl className="grid gap-1 text-sm sm:grid-cols-[10rem_1fr]">
                    <dt className="text-fg-muted">{t('setup.subject')}</dt><dd>{subject || '—'}</dd>
                    <dt className="text-fg-muted">{t('setup.fromEmail')}</dt><dd>{fromName ? `${fromName} <${fromEmail}>` : fromEmail || '—'}</dd>
                    <dt className="text-fg-muted">{t('tabs.audience')}</dt><dd>{isResend ? t('audience.resendShort') : audienceSummary ? `${t(`audience.${source}`)}: ${audienceSummary}` : '—'}</dd>
                  </dl>
                  {!ready ? <Banner tone="warning">{t('review.incomplete')}</Banner> : null}
                  {note ? <Banner tone="success">{note}</Banner> : null}
                </Card>
                <Card className="flex flex-col gap-2"><h2 className="text-md font-semibold">{t('review.preview')}</h2><PreviewPane input={previewInput} /></Card>
                <Card className="flex flex-col gap-2"><h2 className="text-md font-semibold">{t('review.spam')}</h2><SpamPanel input={previewInput} /></Card>
                <Card className="flex flex-col gap-3">
                  <h2 className="text-md font-semibold">{t('ab.title')}</h2>
                  <Switch label={t('ab.enable')} checked={abOn} onCheckedChange={setAbOn} />
                  {abOn ? (
                    <div className="flex flex-col gap-3">
                      <Field label={t('ab.variable')}>{(i) => <Select id={i} value={abVar} onValueChange={(v) => setAbVar(v as AbVariable)} options={(['subject', 'preheader', 'from_name'] as const).map((v) => ({ value: v, label: t(`ab.vars.${v}`) }))} />}</Field>
                      {abValues.map((v, i) => (
                        <Field key={i} label={t('ab.version', { label: String.fromCharCode(65 + i) })}>{(fid) => (
                          <div className="flex gap-2"><Input id={fid} value={v} onChange={(e) => setAbValues(abValues.map((x, j) => (j === i ? e.target.value : x)))} />
                            {abValues.length > 2 ? <Button size="sm" variant="ghost" aria-label={t('ab.remove')} onClick={() => setAbValues(abValues.filter((_, j) => j !== i))}>–</Button> : null}</div>
                        )}</Field>
                      ))}
                      {abValues.length < 4 ? <div><Button size="sm" onClick={() => setAbValues([...abValues, ''])}>{t('ab.add')}</Button></div> : null}
                      <div className="grid gap-3 sm:grid-cols-3">
                        <Field label={t('ab.percent')} hint={t('ab.percentHint')}>{(i) => <Input id={i} type="number" min={1} max={100} value={abPercent} onChange={(e) => setAbPercent(Math.max(1, Math.min(100, Number(e.target.value) || 20)))} />}</Field>
                        <Field label={t('ab.metric')}>{(i) => <Select id={i} value={abMetric} onValueChange={(v) => setAbMetric(v as 'open' | 'click')} options={[{ value: 'open', label: t('ab.open') }, { value: 'click', label: t('ab.click') }]} />}</Field>
                        <Field label={t('ab.hours')}>{(i) => <Input id={i} type="number" min={1} max={168} value={abHours} onChange={(e) => setAbHours(Math.max(1, Math.min(168, Number(e.target.value) || 4)))} />}</Field>
                      </div>
                      <p className="text-sm text-fg-muted">{t('ab.note')}</p>
                    </div>
                  ) : null}
                </Card>
                <Card className="flex flex-col gap-3">
                  <h2 className="text-md font-semibold">{t('review.sendTitle')}</h2>
                  {!abOn ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <SegmentedControl aria-label={t('review.when')} value={when} onValueChange={(v) => setWhen(v as 'now' | 'at')} options={[{ value: 'now', label: t('review.now') }, { value: 'at', label: t('review.later') }]} />
                      {when === 'at' ? <DateTimePicker value={at} onValueChange={setAt} placeholder={t('review.pickTime')} /> : null}
                    </div>
                  ) : <p className="text-sm text-fg-muted">{t('ab.startsNow')}</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button loading={busy === 'test'} disabled={!subject.trim() || !hasBody || !fromEmail.trim()} onClick={() => void onTest()}>{t('review.test')}</Button>
                    <Button variant="primary" loading={busy === 'send'} disabled={!ready || !abReady || (!abOn && when === 'at' && !at)} onClick={() => void onSend()}>{abOn ? t('review.startTest') : when === 'at' ? t('review.schedule') : t('review.send')}</Button>
                  </div>
                  <p className="text-sm text-fg-muted">{t('review.testNote')}</p>
                </Card>
              </div>
            ) : null,
          },
        ]}
      />

      <TemplateGallery open={gallery} onOpenChange={setGallery} onPick={(tpl) => void pickTemplate(tpl)} />
      <SaveTemplateDialog open={saveTpl} onOpenChange={setSaveTpl} defaultName={name} payload={() => ({ subject, preheader, ...(design ? { design } : { bodyHtml: html }) })} />
      <Dialog
        open={importOpen}
        onOpenChange={setImportOpen}
        title={t('code.importTitle')}
        description={t('code.importDescription')}
        size="lg"
        closeLabel={t('close')}
        footer={<Button variant="primary" disabled={!importHtml.trim()} onClick={() => void doImport()}>{t('code.importAction')}</Button>}
      >
        <Textarea aria-label={t('code.label')} rows={14} className="font-mono text-xs" value={importHtml} onChange={(e) => setImportHtml(e.target.value)} />
      </Dialog>
      <Dialog
        open={!!saveBlock}
        onOpenChange={(o) => { if (!o) setSaveBlock(null); }}
        title={t('designer.saveBlockTitle')}
        closeLabel={t('close')}
        footer={<Button variant="primary" disabled={!blockName.trim()} onClick={() => void doSaveBlock()}>{t('designer.saveBlockAction')}</Button>}
      >
        <Field label={t('designer.blockName')}>{(i) => <Input id={i} value={blockName} onChange={(e) => setBlockName(e.target.value)} />}</Field>
      </Dialog>
    </div>
  );
}
