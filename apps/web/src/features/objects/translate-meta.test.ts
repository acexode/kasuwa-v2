import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw';
import { setAccessToken, setTenant } from '@/lib/api';
import { clearTranslationCache, loadTranslations, localizeObjects } from './translate-meta';

type TField = { id: string; label: string; options: { value: string; label: string }[]; position: number; isActive: boolean; isSystem: boolean; type: string; apiName: string };
const field = (o: Pick<TField, 'id' | 'label' | 'options'>): TField => ({ position: 0, isActive: true, isSystem: false, type: 'SELECT', apiName: 'stage', ...o });
const objects = [{ id: 'o1', labelSingular: 'Deal', labelPlural: 'Deals', fields: [field({ id: 'f1', label: 'Stage', options: [{ value: 'NEW', label: 'New' }, { value: 'WON', label: 'Won' }] })] }];

beforeEach(() => { setAccessToken('t'); setTenant('acme'); clearTranslationCache(); });

describe('translated labels', () => {
  it('swaps in object, field and option translations and leaves the rest alone', () => {
    const out = localizeObjects(objects as never, [
      { entityType: 'object', entityId: 'o1', key: 'labelPlural', value: 'Affaires' },
      { entityType: 'field', entityId: 'f1', key: 'label', value: 'Étape' },
      { entityType: 'option', entityId: 'f1:NEW', key: 'label', value: 'Nouveau' },
    ]) as unknown as { labelSingular: string; labelPlural: string; fields: TField[] }[];
    expect(out[0]!.labelPlural).toBe('Affaires');
    expect(out[0]!.labelSingular).toBe('Deal');
    expect(out[0]!.fields[0]!.label).toBe('Étape');
    expect(out[0]!.fields[0]!.options.map((o) => o.label)).toEqual(['Nouveau', 'Won']);
  });

  it('asks the API only for a non-base language, and survives a failure', async () => {
    let asked: string[] = [];
    server.use(http.get('/api/v1/metadata/translations', ({ request }) => { asked.push(new URL(request.url).searchParams.get('locale')!); return HttpResponse.json({ data: [{ entityType: 'object', entityId: 'o1', key: 'labelPlural', value: 'Affaires' }] }); }));
    expect(await loadTranslations('en')).toEqual([]);
    expect(asked).toEqual([]);
    expect(await loadTranslations('fr')).toHaveLength(1);
    expect(asked).toEqual(['fr']);
    clearTranslationCache();
    server.use(http.get('/api/v1/metadata/translations', () => HttpResponse.json({ title: 'no' }, { status: 500 })));
    expect(await loadTranslations('pcm')).toEqual([]);
    asked = [];
  });
});
