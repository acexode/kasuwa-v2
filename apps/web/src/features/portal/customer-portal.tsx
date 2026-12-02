'use client';

import { MarkdownView } from '@/features/knowledge/markdown';
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, Input, Skeleton, Textarea } from '@kasuwa/ui';
import { errMessage, usePortal } from './portal-context';
import { PortalApiError } from './portal-client';
import { RequestCenter, Unavailable, type ListResp } from './request-center';
import { CallbackPage, ChatPage, ContactPage, InvoicesPage } from './customer-selfserve';


type Article = { id: string; slug: string | null; title: string; excerpt: string };


function Help({ article }: { article?: string }) {
  const t = useTranslations('portal.help');
  const p = usePortal();
  const [q, setQ] = useState('');
  const [question, setQuestion] = useState('');
  const [submitted, setSubmitted] = useState('');
  const search = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'kb', submitted], enabled: submitted.length > 1 && !article, queryFn: () => p.get<ListResp<Article>>(`/portal/kb/search?q=${encodeURIComponent(submitted)}`) });
  const art = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'article', article], enabled: !!article, retry: false, queryFn: async () => (await p.get<{ data: Article & { body: string } }>(`/portal/kb/articles/${encodeURIComponent(article!)}`)).data });
  const bot = useMutation({ mutationFn: () => p.send<{ data: { answer: string; citations: { articleId: string; title: string; slug: string | null }[] } }>('POST', '/portal/answer-bot', { question }) });
  if (article) {
    return art.isLoading ? <Skeleton className="h-48" /> : art.data ? (
      <article className="flex flex-col gap-3"><Link href={p.href('/help')} className="text-sm text-fg-muted">{t('back')}</Link><h1 className="text-xl font-semibold">{art.data.title}</h1><MarkdownView source={art.data.body} /></article>
    ) : <EmptyState title={t('articleMissing')} />;
  }
  const unavailable = search.data?.meta?.available === false;
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSubmitted(q.trim()); }} role="search">
          <Input aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Button variant="primary" type="submit">{t('searchButton')}</Button>
        </form>
        {unavailable && <Unavailable />}
        <ul className="flex flex-col gap-2">
          {search.data?.data.map((a) => (
            <li key={a.id}><Link href={p.href(`/help/${a.slug ?? a.id}`)}><Card className="hover:bg-surface-hover"><p className="font-medium">{a.title}</p><p className="text-sm text-fg-muted">{a.excerpt}</p></Card></Link></li>
          ))}
        </ul>
        {search.data && !unavailable && !search.data.data.length && <p className="text-fg-muted">{t('noResults')}</p>}
      </section>
      {p.can('answerbot.use') && p.me.capabilities.assistant !== false && (
        <Card className="flex flex-col gap-2">
          <h2 className="font-semibold">{t('askTitle')}</h2>
          <Textarea aria-label={t('askTitle')} rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} />
          <Button variant="secondary" loading={bot.isPending} disabled={question.trim().length < 3} onClick={() => bot.mutate()}>{t('ask')}</Button>
          {bot.error && <Banner tone="info">{(bot.error as PortalApiError).status === 503 ? t('botUnavailable') : errMessage(bot.error, t('botFailed'))}</Banner>}
          {bot.data && (
            <div role="status" className="flex flex-col gap-2">
              <p className="whitespace-pre-wrap">{bot.data.data.answer}</p>
              {bot.data.data.citations.length > 0 && <p className="text-sm text-fg-muted">{t('sources')}: {bot.data.data.citations.map((c) => <Link key={c.articleId} className="underline" href={p.href(`/help/${c.slug ?? c.articleId}`)}>{c.title}</Link>)}</p>}
              <Link href={p.href('/tickets')} className="text-sm underline">{t('stillStuck')}</Link>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

export function CustomerPortal({ path }: { path: string[] }) {
  const t = useTranslations('portal.home');
  const p = usePortal();
  const [a, b] = path;
  if (a === 'tickets') return <RequestCenter id={b} />;
  if (a === 'help') return <Help article={b} />;
  if (a === 'invoices' && p.me.capabilities.invoices) return <InvoicesPage />;
  if (a === 'contact' && p.me.capabilities.contact) return <ContactPage />;
  if (a === 'callback' && p.me.capabilities.callback) return <CallbackPage />;
  if (a === 'chat' && p.me.capabilities.chat) return <ChatPage />;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('welcome', { name: p.me.name || p.me.email })}</h1>
      {p.info.branding.welcome && <p className="text-fg-muted">{p.info.branding.welcome}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {p.can('tickets.read') && <Link href={p.href('/tickets')}><Card className="hover:bg-surface-hover"><p className="font-medium">{t('myTickets')}</p><p className="text-sm text-fg-muted">{t('myTicketsHint')}</p></Card></Link>}
        {p.can('kb.read') && <Link href={p.href('/help')}><Card className="hover:bg-surface-hover"><p className="font-medium">{t('help')}</p><p className="text-sm text-fg-muted">{t('helpHint')}</p></Card></Link>}
        {p.me.capabilities.invoices && p.can('account.users') && <Link href={p.href('/invoices')}><Card className="hover:bg-surface-hover"><p className="font-medium">{t('invoices')}</p><p className="text-sm text-fg-muted">{t('invoicesHint')}</p></Card></Link>}
        {p.me.capabilities.callback && <Link href={p.href('/callback')}><Card className="hover:bg-surface-hover"><p className="font-medium">{t('callback')}</p><p className="text-sm text-fg-muted">{t('callbackHint')}</p></Card></Link>}
        {p.me.capabilities.chat && <Link href={p.href('/chat')}><Card className="hover:bg-surface-hover"><p className="font-medium">{t('chat')}</p><p className="text-sm text-fg-muted">{t('chatHint')}</p></Card></Link>}
        {p.me.capabilities.contact && <Link href={p.href('/contact')}><Card className="hover:bg-surface-hover"><p className="font-medium">{t('contact')}</p><p className="text-sm text-fg-muted">{t('contactHint')}</p></Card></Link>}
        {p.can('community.read') && <Link href={p.href('/community')}><Card className="hover:bg-surface-hover"><p className="font-medium">{t('community')}</p><p className="text-sm text-fg-muted">{t('communityHint')}</p></Card></Link>}
      </div>
    </div>
  );
}
