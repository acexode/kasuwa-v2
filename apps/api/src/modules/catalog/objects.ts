import type { SelectOption } from '@kasuwa/shared';
import { registerStandardObject, type StdFieldDef, type StdObjectDef } from '../../core/metadata/standard-objects';

/**
 * Standard objects of the commerce modules (catalogue, quotes, orders, invoices, payments, subscriptions).
 * Column names are snake_case(apiName); the matching tables are in `db/migrations/*_w42_commerce_objects.sql`.
 */

const opts = (...vals: [string, string?][]): SelectOption[] =>
  vals.map(([value, label], position) => ({ value, label: label ?? value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' '), color: 'gray', position }));

const text = (apiName: string, label: string, extra: Partial<StdFieldDef> = {}): StdFieldDef => ({ apiName, label, type: 'TEXT', ...extra });
const reqText = (apiName: string, label: string): StdFieldDef => text(apiName, label, { isNullable: false, defaultValue: '' });
const cur = (apiName: string, label: string): StdFieldDef => ({ apiName, label, type: 'CURRENCY' });
const num = (apiName: string, label: string, defaultValue?: unknown): StdFieldDef => ({ apiName, label, type: 'NUMERIC', defaultValue });
const int = (apiName: string, label: string, defaultValue?: number): StdFieldDef => ({ apiName, label, type: 'NUMBER', settings: { kind: 'int' }, defaultValue });
const bool = (apiName: string, label: string, defaultValue: boolean): StdFieldDef => ({ apiName, label, type: 'BOOLEAN', isNullable: false, defaultValue });
const date = (apiName: string, label: string): StdFieldDef => ({ apiName, label, type: 'DATE' });
const dt = (apiName: string, label: string): StdFieldDef => ({ apiName, label, type: 'DATE_TIME' });
const uuid = (apiName: string, label: string): StdFieldDef => ({ apiName, label, type: 'UUID' });
const json = (apiName: string, label: string): StdFieldDef => ({ apiName, label, type: 'RAW_JSON' });
const sel = (apiName: string, label: string, options: SelectOption[], defaultValue: string): StdFieldDef => ({ apiName, label, type: 'SELECT', options, isNullable: false, defaultValue });
const rel = (apiName: string, label: string, targetObject: string, required = false): StdFieldDef => ({
  apiName, label, type: 'RELATION', isNullable: !required,
  relation: { kind: 'MANY_TO_ONE', targetObject, onDelete: required ? 'RESTRICT' : 'SET_NULL' },
});

export const TAX_CATEGORY_OPTIONS = opts(['STANDARD'], ['ZERO_RATED', 'Zero rated'], ['EXEMPT']);
export const QUOTE_STATUSES = opts(['DRAFT'], ['IN_REVIEW', 'In review'], ['APPROVED'], ['SENT'], ['ACCEPTED'], ['REJECTED'], ['EXPIRED']);
export const ORDER_STATUSES = opts(['DRAFT'], ['CONFIRMED'], ['FULFILLED'], ['CANCELLED']);
export const INVOICE_STATUSES = opts(['DRAFT'], ['ISSUED'], ['PARTIALLY_PAID', 'Partially paid'], ['PAID'], ['VOID']);
export const PAYMENT_STATUSES = opts(['PENDING'], ['SUCCEEDED'], ['FAILED'], ['REFUNDED']);
export const PAYMENT_TERMS = opts(['DUE_ON_RECEIPT', 'Due on receipt'], ['NET_7', 'Net 7'], ['NET_14', 'Net 14'], ['NET_30', 'Net 30'], ['NET_60', 'Net 60'], ['CUSTOM', 'Custom days']);
export const SUBSCRIPTION_INTERVALS = opts(['WEEKLY'], ['MONTHLY'], ['QUARTERLY'], ['YEARLY']);

/** Totals shared by every priced document. */
const totals = (): StdFieldDef[] => [cur('subtotal', 'Subtotal'), cur('discountTotal', 'Discount'), cur('taxTotal', 'Tax'), cur('whtTotal', 'Withholding tax'), cur('total', 'Total')];
/** Customer PO number and payment terms, shared by quotes and invoices. */
const poTerms = (): StdFieldDef[] => [text('poNumber', 'PO number'), { apiName: 'paymentTerms', label: 'Payment terms', type: 'SELECT', options: PAYMENT_TERMS }, int('paymentTermsDays', 'Payment terms (days)')];
const taxMode =(): StdFieldDef[] => [bool('taxInclusive', 'Prices include tax', false), bool('applyWht', 'Apply withholding tax', false)];

/** Computed line amounts shared by quote, order and invoice lines. */
const lineFields = (): StdFieldDef[] => [
  rel('productId', 'Product', 'product'),
  uuid('parentLineId', 'Parent line'),
  text('description', 'Description'),
  num('quantity', 'Quantity', '1'),
  cur('unitPrice', 'Unit price'),
  num('discountPct', 'Discount %', '0'),
  cur('discountAmount', 'Discount amount'),
  text('taxCategory', 'Tax category', { defaultValue: 'STANDARD' }),
  cur('lineSubtotal', 'Line net'),
  cur('lineTax', 'Line tax'),
  cur('lineTotal', 'Line total'),
  json('taxes', 'Taxes'),
  bool('isBundleParent', 'Bundle parent', false),
];

const def = (apiName: string, labelSingular: string, labelPlural: string, icon: string, tableName: string, labelIdentifierField: string | null, fields: StdFieldDef[]): StdObjectDef =>
  ({ apiName, labelSingular, labelPlural, icon, tableName, labelIdentifierField, fields });

export const COMMERCE_OBJECTS: StdObjectDef[] = [
  def('product', 'Product', 'Products', 'package', 'product', 'name', [
    reqText('name', 'Name'),
    text('sku', 'SKU', { isUnique: true }),
    text('family', 'Family'),
    text('unit', 'Unit'),
    sel('billingPeriod', 'Billing period', opts(['ONE_OFF', 'One-off'], ['MONTHLY'], ['ANNUAL']), 'ONE_OFF'),
    text('description', 'Description'),
    sel('taxCategory', 'Tax category', TAX_CATEGORY_OPTIONS, 'STANDARD'),
    bool('isActive', 'Active', true),
    sel('kind', 'Kind', opts(['PRODUCT'], ['SERVICE'], ['BUNDLE'], ['PLAN']), 'PRODUCT'),
    rel('parentProductId', 'Variant of', 'product'),
    json('variantAttributes', 'Variant attributes'),
    { apiName: 'bundleType', label: 'Bundle type', type: 'SELECT', options: opts(['FIXED'], ['CONFIGURABLE']) },
    json('bundleComponents', 'Bundle components'),
    cur('listPrice', 'List price'),
  ]),
  def('priceBook', 'Price book', 'Price books', 'book-open', 'price_book', 'name', [
    reqText('name', 'Name'),
    text('currency', 'Currency', { isNullable: false, defaultValue: 'NGN' }),
    text('segment', 'Segment'),
    date('validFrom', 'Valid from'),
    date('validTo', 'Valid to'),
    bool('isStandard', 'Standard', false),
    bool('isActive', 'Active', true),
  ]),
  def('priceBookEntry', 'Price book entry', 'Price book entries', 'tag', 'price_book_entry', null, [
    rel('priceBookId', 'Price book', 'priceBook', true),
    rel('productId', 'Product', 'product', true),
    cur('unitPrice', 'Unit price'),
    bool('isActive', 'Active', true),
  ]),
  def('discountSchedule', 'Discount schedule', 'Discount schedules', 'percent', 'discount_schedule', 'name', [
    reqText('name', 'Name'),
    sel('mode', 'Mode', opts(['VOLUME'], ['SLAB'], ['RANGE']), 'VOLUME'),
    rel('productId', 'Product', 'product'),
    json('tiers', 'Tiers'),
    bool('isActive', 'Active', true),
  ]),
  def('productRule', 'Product rule', 'Product rules', 'git-merge', 'product_rule', 'name', [
    reqText('name', 'Name'),
    sel('ruleType', 'Rule', opts(['REQUIRES'], ['EXCLUDES']), 'REQUIRES'),
    rel('productId', 'Product', 'product', true),
    rel('targetProductId', 'Target product', 'product', true),
    text('message', 'Message'),
    bool('isActive', 'Active', true),
  ]),
  def('taxRule', 'Tax rule', 'Tax rules', 'receipt', 'tax_rule', 'name', [
    reqText('name', 'Name'),
    text('code', 'Code', { isNullable: false, defaultValue: 'VAT' }),
    sel('kind', 'Kind', opts(['VAT'], ['WHT', 'Withholding'], ['OTHER']), 'VAT'),
    text('taxCategory', 'Tax category', { isNullable: false, defaultValue: 'STANDARD' }),
    int('rateBps', 'Rate (basis points)', 750),
    bool('isActive', 'Active', true),
  ]),
  def('opportunityProduct', 'Deal product', 'Deal products', 'shopping-cart', 'opportunity_product', 'description', [
    rel('opportunityId', 'Deal', 'opportunity', true),
    rel('productId', 'Product', 'product'),
    text('description', 'Description'),
    num('quantity', 'Quantity', '1'),
    cur('unitPrice', 'Unit price'),
    num('discountPct', 'Discount %', '0'),
    cur('lineTotal', 'Line total'),
  ]),
  def('quote', 'Quote', 'Quotes', 'file-text', 'quote', 'name', [
    reqText('name', 'Name'),
    text('quoteNumber', 'Quote number'),
    rel('opportunityId', 'Deal', 'opportunity'),
    rel('companyId', 'Account', 'company'),
    rel('contactId', 'Contact', 'person'),
    sel('status', 'Status', QUOTE_STATUSES, 'DRAFT'),
    int('version', 'Version', 1),
    uuid('rootQuoteId', 'First version'),
    uuid('supersedesQuoteId', 'Supersedes'),
    date('expiryDate', 'Expiry date'),
    text('currency', 'Currency', { isNullable: false, defaultValue: 'NGN' }),
    rel('priceBookId', 'Price book', 'priceBook'),
    text('baseCurrency', 'Reporting currency'),
    num('fxRate', 'Locked FX rate'),
    date('fxRateDate', 'FX rate date'),
    ...taxMode(),
    ...totals(),
    num('maxDiscountPct', 'Largest line discount %'),
    text('publicToken', 'Public token'),
    dt('sentAt', 'Sent at'),
    dt('respondedAt', 'Responded at'),
    text('responseNote', 'Response note'),
    uuid('approvalRequestId', 'Approval request'),
    text('terms', 'Terms'),
    ...poTerms(),
  ]),
  def('quoteLine', 'Quote line', 'Quote lines', 'list', 'quote_line', 'description', [rel('quoteId', 'Quote', 'quote', true), ...lineFields()]),
  def('salesOrder', 'Sales order', 'Sales orders', 'clipboard-list', 'sales_order', 'orderNumber', [
    text('orderNumber', 'Order number'),
    rel('quoteId', 'Quote', 'quote'),
    rel('opportunityId', 'Deal', 'opportunity'),
    rel('companyId', 'Account', 'company'),
    rel('contactId', 'Contact', 'person'),
    sel('status', 'Status', ORDER_STATUSES, 'DRAFT'),
    date('orderDate', 'Order date'),
    text('currency', 'Currency', { isNullable: false, defaultValue: 'NGN' }),
    ...taxMode(),
    ...totals(),
    text('notes', 'Notes'),
  ]),
  def('salesOrderLine', 'Order line', 'Order lines', 'list', 'sales_order_line', 'description', [rel('salesOrderId', 'Order', 'salesOrder', true), ...lineFields()]),
  def('purchaseOrder', 'Purchase order', 'Purchase orders', 'truck', 'purchase_order', 'poNumber', [
    text('poNumber', 'PO number'),
    rel('vendorId', 'Vendor', 'company'),
    text('vendorName', 'Vendor name'),
    sel('status', 'Status', opts(['DRAFT'], ['SENT'], ['RECEIVED'], ['CANCELLED']), 'DRAFT'),
    date('orderDate', 'Order date'),
    date('expectedDate', 'Expected date'),
    text('currency', 'Currency', { isNullable: false, defaultValue: 'NGN' }),
    ...taxMode(),
    ...totals(),
    text('notes', 'Notes'),
  ]),
  def('purchaseOrderLine', 'PO line', 'PO lines', 'list', 'purchase_order_line', 'description', [rel('purchaseOrderId', 'Purchase order', 'purchaseOrder', true), ...lineFields()]),
  def('invoice', 'Invoice', 'Invoices', 'file-spreadsheet', 'invoice', 'invoiceNumber', [
    text('invoiceNumber', 'Invoice number'),
    sel('kind', 'Kind', opts(['INVOICE'], ['CREDIT_NOTE', 'Credit note']), 'INVOICE'),
    sel('status', 'Status', INVOICE_STATUSES, 'DRAFT'),
    rel('companyId', 'Account', 'company'),
    rel('contactId', 'Contact', 'person'),
    rel('salesOrderId', 'Order', 'salesOrder'),
    rel('quoteId', 'Quote', 'quote'),
    uuid('subscriptionId', 'Subscription'),
    uuid('creditedInvoiceId', 'Credited invoice'),
    date('issueDate', 'Issue date'),
    date('dueDate', 'Due date'),
    text('currency', 'Currency', { isNullable: false, defaultValue: 'NGN' }),
    ...taxMode(),
    ...totals(),
    cur('amountPaid', 'Amount paid'),
    cur('balanceDue', 'Balance due'),
    text('publicToken', 'Public token'),
    text('irn', 'IRN'),
    text('qrPayload', 'QR payload'),
    sel('eInvoiceStatus', 'E-invoice status', opts(['NOT_SUBMITTED', 'Not submitted'], ['PENDING'], ['ACCEPTED'], ['REJECTED']), 'NOT_SUBMITTED'),
    text('notes', 'Notes'),
    ...poTerms(),
    bool('remindersEnabled', 'Automatic reminders', true),
  ]),
  def('invoiceLine', 'Invoice line', 'Invoice lines', 'list', 'invoice_line', 'description', [rel('invoiceId', 'Invoice', 'invoice', true), ...lineFields()]),
  def('payment', 'Payment', 'Payments', 'banknote', 'payment', 'reference', [
    rel('invoiceId', 'Invoice', 'invoice'),
    cur('amount', 'Amount'),
    text('provider', 'Provider'),
    text('reference', 'Reference'),
    sel('status', 'Status', PAYMENT_STATUSES, 'PENDING'),
    text('method', 'Method'),
    dt('paidAt', 'Paid at'),
    text('payerEmail', 'Payer email'),
    text('payerName', 'Payer name'),
    text('narration', 'Narration'),
    { apiName: 'feeMinor', label: 'Provider fee (minor units)', type: 'NUMBER', settings: { kind: 'bigint' } },
    { apiName: 'feeSource', label: 'Fee source', type: 'SELECT', options: opts(['PROVIDER'], ['CALCULATED']) },
    json('raw', 'Provider payload'),
    uuid('paymentLinkId', 'Payment link'),
  ]),
  def('paymentLink', 'Payment link', 'Payment links', 'link', 'payment_link', 'reference', [
    rel('invoiceId', 'Invoice', 'invoice'),
    rel('quoteId', 'Quote', 'quote'),
    cur('amount', 'Amount'),
    text('provider', 'Provider'),
    text('reference', 'Reference'),
    text('url', 'URL'),
    sel('status', 'Status', opts(['ACTIVE'], ['PAID'], ['EXPIRED'], ['CANCELLED']), 'ACTIVE'),
    dt('expiresAt', 'Expires at'),
  ]),
  def('subscription', 'Subscription', 'Subscriptions', 'repeat', 'subscription', 'name', [
    reqText('name', 'Name'),
    rel('companyId', 'Account', 'company'),
    rel('contactId', 'Contact', 'person'),
    rel('planProductId', 'Plan', 'product', true),
    num('quantity', 'Quantity', '1'),
    cur('unitPrice', 'Unit price'),
    text('currency', 'Currency', { isNullable: false, defaultValue: 'NGN' }),
    sel('interval', 'Interval', SUBSCRIPTION_INTERVALS, 'MONTHLY'),
    int('intervalCount', 'Every N intervals', 1),
    date('startDate', 'Start date'),
    date('nextBillDate', 'Next bill date'),
    date('endDate', 'End date'),
    sel('status', 'Status', opts(['ACTIVE'], ['PAUSED'], ['CANCELLED'], ['ENDED']), 'ACTIVE'),
    bool('taxInclusive', 'Prices include tax', false),
    uuid('lastInvoiceId', 'Last invoice'),
    int('paymentTermsDays', 'Payment terms (days)', 14),
  ]),
];

let registered = false;
/** Idempotent so tests and hot reloads can import the module more than once. */
export function registerCommerceObjects(): void {
  if (registered) return;
  registered = true;
  for (const o of COMMERCE_OBJECTS) registerStandardObject(o);
}
registerCommerceObjects();
