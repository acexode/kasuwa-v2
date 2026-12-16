'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Select, Sheet } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { relBtn, relPrimary } from '@/features/relay/relay-ui';
import { useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from '@/features/catalog/commerce';
import { daysOf, TermsField, termsBody, termsFromDays, type Terms } from '@/features/invoices/payment-terms';
import { canLeave, editsLines, lineBody, linesFromQuote, STEPS, type Step, type WizardLine, type WizardSource } from './quote-wizard-logic';

type Named = Row & { name: string };
type Product = Named & { sku: string | null; listPrice?: Money | null };
type Priced = { currency: string; totals: { totalMinor: string } };

const fieldBox = 'flex h-10 items-center rounded-[10px] bg-surface px-3 text-md shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]';
const labelCls = 'text-[13px] font-medium';
const choice = (on: boolean) => `flex flex-col gap-1 rounded-[10px] border-0 p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus ${on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken'}`;

/** New quote wizard: Template (blank, a deal or an earlier quote), then Products, then Send. The quote opens in the builder when done. */
export function NewQuotePanel({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('quoteDoc');
  const f = useFormat();
  const opps = useRecords<Named>('opportunity', { sort: 'name:asc' });
  const quotes = useRecords<Named>('quote', { sort: 'createdAt:desc', limit: 50 });
  const products = useRecords<Product>('product', { sort: 'name:asc', filter: { isActive: { eq: true } } });
  const settings = useCommerceGet<{ paymentTermsDays?: number }>('/commerce/settings');
  const [step, setStep] = useState<Step>('template');
  const [source, setSource] = useState<WizardSource>('blank');
  const [dealId, setDealId] = useState('');
  const [copyId, setCopyId] = useState('');
  const [name, setName] = useState('');
  const [po, setPo] = useState('');
  const [terms, setTerms] = useState<Terms | null>(null);
  const [lines, setLines] = useState<WizardLine[]>([]);
  const [loadedFor, setLoadedFor] = useState('');
  const chosen = terms ?? termsFromDays(settings.data?.paymentTermsDays);
  const state = { source, dealId, copyId, name, termsOk: daysOf(chosen) !== null, lines };
  const extra = { poNumber: po.trim() || undefined, ...termsBody(chosen) };
  const index = STEPS.indexOf(step);

  const reset = () => { setStep('template'); setSource('blank'); setDealId(''); setCopyId(''); setName(''); setPo(''); setTerms(null); setLines([]); setLoadedFor(''); };

  // Entering Products from a copy brings that quote's lines in once.
  useEffect(() => {
    if (step !== 'products' || source !== 'copy' || !copyId || loadedFor === copyId) return;
    setLoadedFor(copyId);
    void api.get<{ data: Parameters<typeof linesFromQuote>[0] }>(`/quotes/${copyId}/lines`).then((r) => setLines(linesFromQuote(r.data))).catch((e) => notify.error(e));
  }, [step, source, copyId, loadedFor]);

  const priceBody = { lines: lineBody(lines) };
  const preview = useQuery({
    queryKey: qk(getTenant(), 'commerce', 'wizard-price', priceBody),
    queryFn: async () => (await api.post<{ data: Priced }>('/quotes/price', priceBody)).data,
    enabled: open && step === 'send' && editsLines(state) && lines.length > 0,
  });

  const create = useCommerceAction(async (send: boolean) => {
    const made = source === 'deal'
      ? await api.post<{ data: Row }>(`/quotes/from-opportunity/${dealId}`, { ...(name ? { name } : {}), ...extra })
      : await api.post<{ data: Row }>('/records/quote', { name, ...extra });
    const id = made.data.id;
    if (editsLines(state) && lines.length) await api.put(`/quotes/${id}/lines`, { lines: lineBody(lines) });
    if (send) {
      // A quote that needs discount approval cannot go out yet: it still opens in the builder as a draft.
      try { await api.post(`/quotes/${id}/send`); notify.success(t('wizard.sent')); } catch (e) { notify.error(e); }
    }
    return id;
  }, { onDone: (id) => window.location.assign(`/${getTenant()}/quotes/${id}`) });

  const setQty = (key: string, quantity: number) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, quantity } : l)));
  const addProduct = (id: string) => {
    const p = (products.data ?? []).find((x) => x.id === id);
    if (!p) return;
    setLines((ls) => {
      const have = ls.find((l) => l.productId === id);
      return have ? ls.map((l) => (l === have ? { ...l, quantity: l.quantity + 1 } : l)) : [...ls, { key: `p${id}`, productId: id, label: p.name, quantity: 1, discountPct: 0, unitPriceMinor: null }];
    });
  };

  const sources: { id: WizardSource; title: string; hint: string }[] = [
    { id: 'blank', title: t('wizard.blank'), hint: t('wizard.blankHint') },
    { id: 'deal', title: t('wizard.deal'), hint: t('wizard.dealHint') },
    { id: 'copy', title: t('wizard.copy'), hint: t('wizard.copyHint') },
  ];
  const last = step === 'send';

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}
      title={t('panel.title')}
      subtitle={t('wizard.stepOf', { n: index + 1, total: STEPS.length, name: t(`wizard.step.${step}`) })}
      closeLabel={t('panel.close')}
      className="!max-w-[480px]"
      footer={
        <>
          <button type="button" className={relBtn} onClick={() => (index === 0 ? onOpenChange(false) : setStep(STEPS[index - 1]!))}>{index === 0 ? t('panel.cancel') : t('wizard.back')}</button>
          {last ? (
            <>
              <button type="button" className={relBtn} disabled={create.isPending} onClick={() => create.mutate(false)}>{t('wizard.saveDraft')}</button>
              <button type="button" className={relPrimary} disabled={create.isPending || (editsLines(state) && lines.length === 0)} title={editsLines(state) && lines.length === 0 ? t('wizard.sendNeedsProducts') : undefined} onClick={() => create.mutate(true)}>{t('wizard.createSend')}</button>
            </>
          ) : (
            <button type="button" className={relPrimary} disabled={!canLeave(step, state)} onClick={() => setStep(STEPS[index + 1]!)}>{t('wizard.next')}</button>
          )}
        </>
      }
    >
      <ol className="m-0 flex list-none gap-2 px-6 pt-4 pb-0 text-[12px]" aria-label={t('wizard.steps')}>
        {STEPS.map((s, i) => (
          <li key={s} aria-current={s === step ? 'step' : undefined} className={`flex-1 border-t-2 pt-1.5 ${i <= index ? 'border-jade font-semibold text-ink' : 'border-ring text-slate'}`}>{t(`wizard.step.${s}`)}</li>
        ))}
      </ol>
      {step === 'template' && (
        <div className="flex flex-col gap-5 px-6 py-5">
          <div role="radiogroup" aria-label={t('wizard.step.template')} className="grid grid-cols-1 gap-2">
            {sources.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={source === s.id} onClick={() => setSource(s.id)} className={choice(source === s.id)}>
                <span className="text-[14px] font-semibold">{s.title}</span>
                <span className="text-[12px] text-slate">{s.hint}</span>
              </button>
            ))}
          </div>
          {source === 'deal' && (
            <div className="flex flex-col gap-1">
              <span className={labelCls}>{t('panel.deal')}</span>
              <Select aria-label={t('panel.deal')} value={dealId} placeholder={t('wizard.pickDeal')} onValueChange={setDealId} options={(opps.data ?? []).map((o) => ({ value: o.id, label: o.name }))} />
            </div>
          )}
          {source === 'copy' && (
            <div className="flex flex-col gap-1">
              <span className={labelCls}>{t('wizard.copyFrom')}</span>
              <Select aria-label={t('wizard.copyFrom')} value={copyId} placeholder={t('wizard.pickQuote')} onValueChange={setCopyId} options={(quotes.data ?? []).map((o) => ({ value: o.id, label: o.name }))} />
            </div>
          )}
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t('panel.name')}</span>
            <span className={fieldBox}><input value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus" /></span>
          </label>
          <div className="flex gap-3">
            <TermsField value={chosen} onChange={setTerms} label={t('panel.terms')} />
            <label className="flex w-[160px] flex-col gap-1"><span className={labelCls}>{t('panel.po')}</span><span className={fieldBox}><input value={po} maxLength={60} onChange={(e) => setPo(e.target.value)} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus" /></span></label>
          </div>
        </div>
      )}
      {step === 'products' && (
        <div className="flex flex-col gap-4 px-6 py-5">
          {!editsLines(state) ? (
            <p className="m-0 text-[14px] text-slate">{t('wizard.dealProducts')}</p>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <span className={labelCls}>{t('wizard.addProduct')}</span>
                <Select aria-label={t('wizard.addProduct')} value="" placeholder={t('wizard.pickProduct')} onValueChange={addProduct} options={(products.data ?? []).map((p) => ({ value: p.id, label: p.sku ? `${p.name} · ${p.sku}` : p.name }))} />
              </div>
              {lines.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('wizard.noProducts')}</p> : (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {lines.map((l) => (
                    <li key={l.key} className="flex items-center gap-2 rounded-[10px] px-3 py-2 shadow-[inset_0_0_0_1px_var(--k-ring)]">
                      <span className="min-w-0 flex-1 truncate text-[14px]">{l.label || t('wizard.customLine')}</span>
                      <input type="number" min={1} aria-label={t('wizard.qty', { name: l.label })} value={l.quantity} onChange={(e) => setQty(l.key, Number(e.target.value))} className="h-8 w-16 rounded-[8px] bg-transparent px-2 text-right text-[13px] tabular-nums shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus" />
                      <button type="button" aria-label={t('wizard.remove', { name: l.label })} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="border-0 bg-transparent p-1 text-[13px] text-slate outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus">×</button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
      {step === 'send' && (
        <dl className="m-0 flex flex-col gap-3 px-6 py-5 text-[14px]">
          <div className="flex justify-between gap-4"><dt className="text-slate">{t('panel.name')}</dt><dd className="m-0 font-medium">{name || (opps.data ?? []).find((o) => o.id === dealId)?.name}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-slate">{t('wizard.startedFrom')}</dt><dd className="m-0 font-medium">{sources.find((s) => s.id === source)?.title}</dd></div>
          {editsLines(state) && <div className="flex justify-between gap-4"><dt className="text-slate">{t('wizard.productCount')}</dt><dd className="m-0 font-medium tabular-nums">{lines.length}</dd></div>}
          {preview.data && <div className="flex justify-between gap-4 border-t border-ring pt-3 text-[16px]"><dt className="font-semibold">{t('wizard.total')}</dt><dd className="m-0 font-semibold tabular-nums">{f.money({ amountMinor: preview.data.totals.totalMinor, currencyCode: preview.data.currency })}</dd></div>}
          <p className="m-0 text-[12px] text-slate">{t('wizard.sendHint')}</p>
        </dl>
      )}
    </Sheet>
  );
}
