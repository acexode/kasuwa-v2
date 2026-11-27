'use client';

import { useTranslations } from 'next-intl';
import { Breadcrumb, Button } from '@kasuwa/ui';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';
import { useCommandScope } from '@/shell/registry/commands';
import { RecordView } from './record-view';
import { useObjectMeta } from './use-object';

/** PLACEHOLDER record page: wave 2 replaces it. Activates the 'record' command scope while mounted. */
export function RecordDetailPage({ object, id }: { object: string; id: string }) {
  const t = useTranslations('objects');
  const { tenant } = useParams<{ tenant: string }>();
  const meta = useObjectMeta(object);
  useCommandScope('record');
  return (
    <div className="mx-auto max-w-3xl">
      <BreadcrumbSlot>
        <Breadcrumb
          navLabel={t('breadcrumb')}
          linkComponent={({ href, className, children }) => <Link href={href} className={className}>{children}</Link>}
          items={[{ label: meta.data?.labelPlural ?? object, href: `/${tenant}/objects/${object}` }, { label: id.slice(0, 8) }]}
        />
      </BreadcrumbSlot>
      <PageActions>
        <Button size="sm" disabled>{t('edit')}</Button>
      </PageActions>
      <RecordView object={object} id={id} />
    </div>
  );
}
