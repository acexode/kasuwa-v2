'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { FormField } from '@kasuwa/shared';
import { Sheet } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useMkAction } from '@/features/marketing/hooks';
import { slugify, type FormSettings } from './form-model';

type Template = { key: 'lead' | 'event' | 'survey'; fields: (t: (k: string) => string) => FormField[]; settings: FormSettings; target: 'lead' | 'contact' };
const f = (key: string, label: string, type: FormField['type'], mapTo: string, extra: Partial<FormField> = {}): FormField => ({ key, label, type, required: false, mapTo, ...extra });

const TEMPLATES: Template[] = [
  {
    key: 'lead', target: 'lead', settings: { audience: 'lead', purpose: 'lead_capture' },
    fields: (t) => [f('fullName', t('field.fullName'), 'text', 'fullName', { required: true }), f('phone', t('field.whatsapp'), 'phone', 'phone', { required: true }), f('email', t('field.email'), 'email', 'email'), f('company', t('field.company'), 'text', 'company'), f('consent', t('field.consentWhatsapp'), 'consent', 'custom', { consent: { channel: 'whatsapp', purpose: 'marketing' } })],
  },
  {
    key: 'event', target: 'contact', settings: { audience: 'lead_and_contact' },
    fields: (t) => [f('fullName', t('field.fullName'), 'text', 'fullName', { required: true }), f('email', t('field.email'), 'email', 'email', { required: true }), f('phone', t('field.whatsapp'), 'phone', 'phone'), f('consent', t('field.consentReminders'), 'consent', 'custom', { consent: { channel: 'whatsapp', purpose: 'marketing' } })],
  },
  {
    key: 'survey', target: 'contact', settings: { audience: 'contact', purpose: 'survey' },
    fields: (t) => [f('rating', t('field.rating'), 'select', 'custom', { required: true, options: [t('field.great'), t('field.fine'), t('field.poor')] }), f('phone', t('field.phone'), 'phone', 'phone', { required: true })],
  },
];

/** Starting points for a new form: pick one and the builder opens on it as a draft. */
export function FormTemplates({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('mktB.forms.templatesSheet');
  const router = useRouter();
  const create = useMkAction(async (tpl: Template) => {
    const name = t(`names.${tpl.key}`);
    const suffix = Math.random().toString(36).slice(2, 6);
    return (await api.post<{ data: { id: string } }>('/records/marketingForm', { name, slug: `${slugify(name)}-${suffix}`, target: tpl.target, fields: tpl.fields(t as unknown as (k: string) => string), settings: tpl.settings })).data;
  }, { onDone: (r) => { onOpenChange(false); router.push(`/${getTenant()}/marketing/forms/${r.id}`); } });
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('title')} subtitle={t('subtitle')}>
      <ul className="m-0 flex list-none flex-col gap-3 p-6">
        {TEMPLATES.map((tpl) => (
          <li key={tpl.key}>
            <button type="button" disabled={create.isPending} onClick={() => create.mutate(tpl)} className="flex w-full flex-col gap-1 rounded-[12px] border-0 bg-surface p-4 text-left shadow-[0_0_0_1px_var(--k-ring)] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">
              <span className="text-[14px] font-semibold">{t(`names.${tpl.key}`)}</span>
              <span className="text-[13px] text-slate">{t(`about.${tpl.key}`)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
