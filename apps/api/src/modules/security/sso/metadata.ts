/**
 * Minimal SAML IdP metadata reader: pulls out what Kasuwa needs (entity id, SSO URL, signing certificates).
 * Deliberately regex-based on a size-capped input; no entity expansion, no DTD processing, so XXE is not possible.
 */
export type SamlIdpMetadata = { entityId: string; entryPoint: string; certs: string[] };

const MAX_BYTES = 512 * 1024;

export class MetadataError extends Error {}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"|\\b${name}\\s*=\\s*'([^']*)'`).exec(tag);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

export function parseSamlMetadata(xml: string): SamlIdpMetadata {
  if (xml.length > MAX_BYTES) throw new MetadataError('Metadata is too large');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new MetadataError('DTDs are not allowed in metadata');
  const ent = /<(?:\w+:)?EntityDescriptor\b[^>]*>/.exec(xml);
  const entityId = ent ? attr(ent[0], 'entityID') : null;
  if (!entityId) throw new MetadataError('No EntityDescriptor/entityID found');
  if (!/<(?:\w+:)?IDPSSODescriptor\b/.test(xml)) throw new MetadataError('Metadata does not describe an identity provider');

  const services = [...xml.matchAll(/<(?:\w+:)?SingleSignOnService\b[^>]*>/g)].map((m) => ({ binding: attr(m[0], 'Binding') ?? '', url: attr(m[0], 'Location') ?? '' }));
  const pick = services.find((s) => s.binding.endsWith('HTTP-Redirect')) ?? services.find((s) => s.binding.endsWith('HTTP-POST')) ?? services[0];
  if (!pick?.url) throw new MetadataError('No SingleSignOnService found');
  if (!/^https:\/\//i.test(pick.url)) throw new MetadataError('SSO URL must be https');

  // Signing certs only (use="signing" or unspecified); encryption certs are not used to verify assertions.
  const certs: string[] = [];
  for (const kd of xml.matchAll(/<(?:\w+:)?KeyDescriptor\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?KeyDescriptor>/g)) {
    const use = attr(kd[1] ?? '', 'use');
    if (use && use !== 'signing') continue;
    for (const c of (kd[2] ?? '').matchAll(/<(?:\w+:)?X509Certificate>([\s\S]*?)<\/(?:\w+:)?X509Certificate>/g)) certs.push((c[1] ?? '').replace(/\s+/g, ''));
  }
  if (certs.length === 0) throw new MetadataError('No signing certificate found');
  return { entityId, entryPoint: pick.url, certs };
}
