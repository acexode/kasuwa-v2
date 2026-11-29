import { PublicInvoicePage } from '@/features/invoices/public-invoice-page';

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PublicInvoicePage token={token} />;
}
