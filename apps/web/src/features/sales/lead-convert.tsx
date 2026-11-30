'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Checkbox, Dialog, Field, Input, Skeleton, Tag, parseMinor } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import type { WidgetProps } from '@/features/layouts/types';
import { sales, type ConvertResult } from './api';

const label = (v: unknown): string => {
  if (v && typeof v === 'object') {
    const o = v as { firstName?: string; lastName?: string; primaryEmail?: string };
    return [o.firstName, o.lastName].filter(Boolean).join(' ') || o.primaryEmail || '';
  }
  return v == null ? '' : String(v);
};

/**
 * Convert wizard. Step 1 shows what will be created (the admin field mapping applied) and any likely duplicates, so the
 * user can link instead of creating; step 2 collects the optional opportunity; step 3 shows the result with links.
 */
export function LeadConvertDialog({ leadId, open, onOpenChange, onDone }: { leadId: string; open: boolean; onOpenChange: (o: boolean) => void; onDone?: (r: ConvertResult) => void }) {
  const t = useTranslations('sales.convert');
  const qc = useQueryClient();
  const preview = useQuery({ queryKey: qk(getTenant(), 'sales', 'convert-preview', leadId), queryFn: () => sales.preview(leadId), enabled: open });
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [linkPerson, setLinkPerson] = useState<string | null>(null);
  const [linkCompany, setLinkCompany] = useState<string | null>(null);
  const [withOpp, setWithOpp] = useState(false);
  const [oppName, setOppName] = useState('');
  const [amount, setAmount] = useState('');
  const [result, setResult] = useState<ConvertResult | null>(null);

  const convert = useMutation({
    mutationFn: () => {
      const minor = amount ? parseMinor(amount) : null;
      return sales.convert(leadId, {
        ...(linkPerson ? { personId: linkPerson } : {}),
        ...(linkCompany ? { companyId: linkCompany } : {}),
        opportunity: withOpp ? { ...(oppName ? { name: oppName } : {}), ...(minor ? { amount: { amountMinor: minor, currencyCode: 'NGN' } } : {}) } : null,
      });
    },
    onSuccess: (r) => {
      setResult(r);
      setStep(3);
      void qc.invalidateQueries();
      onDone?.(r);
    },
    onError: (e) => notify.error(e),
  });

  const p = preview.data;
  const dupPeople = p?.candidates.person.filter((c) => c.score >= 0.85) ?? [];
  const dupCompanies = p?.candidates.company.filter((c) => c.score >= 0.85) ?? [];
  const tenant = getTenant();

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={t('title')}
      description={step === 3 ? undefined : t(`step${step}`)}
      closeLabel={t('close')}
      footer={
        step === 1 ? <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!p || p.isConverted} onClick={() => setStep(2)}>{t('next')}</Button>
        </> : step === 2 ? <>
          <Button variant="ghost" onClick={() => setStep(1)}>{t('back')}</Button>
          <Button variant="primary" disabled={convert.isPending} onClick={() => convert.mutate()}>{t('convert')}</Button>
        </> : <Button variant="primary" onClick={() => onOpenChange(false)}>{t('close')}</Button>
      }
    >
      {preview.isLoading ? <Skeleton className="h-32" /> : !p ? null : step === 1 ? (
        <div className="flex flex-col gap-3" data-testid="convert-step-1">
          {p.isConverted && <p className="text-danger">{t('already')}</p>}
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-fg-muted">{t('contact')}</dt><dd>{label(p.mapped.person.name) || '–'}</dd>
            <dt className="text-fg-muted">{t('account')}</dt><dd>{label(p.mapped.company.name) || t('noAccount')}</dd>
          </dl>
          {dupPeople.length > 0 && (
            <fieldset className="flex flex-col gap-1">
              <legend className="text-sm font-medium">{t('possibleContacts')}</legend>
              {dupPeople.map((d) => (
                <Checkbox key={d.id} checked={linkPerson === d.id} onCheckedChange={(v) => setLinkPerson(v === true ? d.id : null)} label={<span>{t('linkTo')} <a className="underline" href={`/${tenant}/objects/person/${d.id}`}>{d.id.slice(0, 8)}</a> <Tag color={d.score >= 0.999 ? 'red' : 'amber'}>{Math.round(d.score * 100)}%</Tag></span>} />
              ))}
            </fieldset>
          )}
          {dupCompanies.length > 0 && (
            <fieldset className="flex flex-col gap-1">
              <legend className="text-sm font-medium">{t('possibleAccounts')}</legend>
              {dupCompanies.map((d) => (
                <Checkbox key={d.id} checked={linkCompany === d.id} onCheckedChange={(v) => setLinkCompany(v === true ? d.id : null)} label={<span>{t('linkTo')} <a className="underline" href={`/${tenant}/objects/company/${d.id}`}>{d.id.slice(0, 8)}</a> <Tag color={d.score >= 0.999 ? 'red' : 'amber'}>{Math.round(d.score * 100)}%</Tag></span>} />
              ))}
            </fieldset>
          )}
        </div>
      ) : step === 2 ? (
        <div className="flex flex-col gap-3" data-testid="convert-step-2">
          <Checkbox checked={withOpp} onCheckedChange={(v) => setWithOpp(v === true)} label={t('createOpportunity')} />
          {withOpp && <>
            <Field label={t('oppName')}>{(id) => <Input id={id} value={oppName} placeholder={String(p.mapped.opportunity.name ?? '')} onChange={(e) => setOppName(e.target.value)} />}</Field>
            <Field label={t('amount')} hint="NGN">{(id) => <Input id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
          </>}
        </div>
      ) : result && (
        <ul className="flex flex-col gap-1 text-sm" data-testid="convert-result">
          {result.personId && <li><a className="underline" href={`/${tenant}/objects/person/${result.personId}`}>{t(result.linked.person ? 'linkedContact' : 'createdContact')}</a></li>}
          {result.companyId && <li><a className="underline" href={`/${tenant}/objects/company/${result.companyId}`}>{t(result.linked.company ? 'linkedAccount' : 'createdAccount')}</a></li>}
          {result.opportunityId && <li><a className="underline" href={`/${tenant}/objects/opportunity/${result.opportunityId}`}>{t('createdOpportunity')}</a></li>}
        </ul>
      )}
    </Dialog>
  );
}

/** Record-page widget for leads: the Convert button, or a note with links once the lead is converted. */
export function LeadConvertWidget({ recordId, record }: WidgetProps) {
  const t = useTranslations('sales.convert');
  const [open, setOpen] = useState(false);
  const tenant = getTenant();
  if (record.isConverted) {
    const link = (object: string, id: unknown, text: string) => (typeof id === 'string' ? <li><a className="underline" href={`/${tenant}/objects/${object}/${id}`}>{text}</a></li> : null);
    return (
      <div className="flex flex-col gap-1 text-sm" data-testid="lead-converted">
        <Tag color="purple">{t('converted')}</Tag>
        <ul>{link('person', record.convertedPersonId, t('createdContact'))}{link('company', record.convertedCompanyId, t('createdAccount'))}{link('opportunity', record.convertedOpportunityId, t('createdOpportunity'))}</ul>
      </div>
    );
  }
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>{t('title')}</Button>
      <LeadConvertDialog leadId={recordId} open={open} onOpenChange={setOpen} />
    </>
  );
}
