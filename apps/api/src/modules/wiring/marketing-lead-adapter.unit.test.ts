import { describe, expect, it, vi } from 'vitest';
import { systemContext } from '../../core/request-context/request-context';
import type { LeadCaptureService } from '../leads/capture.service';
import type { LeadPort } from '../marketing/ports';
import { MarketingLeadAdapter } from './port-adapters';

const ctx = systemContext('00000000-0000-0000-0000-000000000001');

describe('forms aimed at leads', () => {
  it('create only the lead and link the existing contact with the same email', async () => {
    const capture = vi.fn().mockResolvedValue({ outcome: 'created', leadId: 'lead-1', ownerId: null, existingContactId: 'person-9' });
    const contacts: LeadPort = { captureLead: vi.fn() };
    const adapter = new MarketingLeadAdapter({ capture } as unknown as LeadCaptureService, contacts);
    const r = await adapter.captureLead(ctx, { email: 'a@b.co', firstName: 'A' }, { kind: 'form', id: 'f', target: 'lead' });
    expect(r).toEqual({ personId: 'person-9', leadId: 'lead-1', created: true });
    expect(contacts.captureLead).not.toHaveBeenCalled();
  });

  it('never creates a contact when no contact exists', async () => {
    const capture = vi.fn().mockResolvedValue({ outcome: 'created', leadId: 'lead-2', ownerId: null, existingContactId: null });
    const contacts: LeadPort = { captureLead: vi.fn() };
    const r = await new MarketingLeadAdapter({ capture } as unknown as LeadCaptureService, contacts).captureLead(ctx, { email: 'new@b.co' }, { kind: 'form', target: 'lead' });
    expect(r.personId).toBeNull();
    expect(contacts.captureLead).not.toHaveBeenCalled();
  });
});
