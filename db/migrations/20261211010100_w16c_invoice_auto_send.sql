-- Send an invoice to the customer as soon as it is issued. Null means off.
alter table commerce_setting add column auto_send_invoices jsonb;
