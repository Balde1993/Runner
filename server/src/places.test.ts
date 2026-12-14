import assert from 'node:assert/strict';
import test from 'node:test';
import { createPhotonPlaces, formatAddress } from './places.ts';

/** A fake Photon: answers with the features given, and records the URLs asked. */
function fakePhoton(features: unknown[]) {
  const urls: string[] = [];
  const fetch = (async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify({ features }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  return { urls, places: createPhotonPlaces({ baseUrl: 'http://photon.test', fetch }) };
}

const feat = (lon: number, lat: number, properties: Record<string, unknown>) => ({ geometry: { coordinates: [lon, lat] }, properties });

test('formatAddress: via e numero, poi CAP e comune', () => {
  assert.equal(formatAddress({ street: 'Via Dante', housenumber: '3', postcode: '20123', city: 'Milano' }), 'Via Dante 3, 20123 Milano');
  assert.equal(formatAddress({ street: 'Via Dante', city: 'Milano' }), 'Via Dante, Milano');
});

test('comuni: solo italiani, con il riquadro della zona, senza doppioni', async () => {
  const { places, urls } = fakePhoton([
    feat(9.23, 45.53, { name: 'Sesto San Giovanni', county: 'Milano', countrycode: 'IT', extent: [9.2, 45.55, 9.26, 45.51] }),
    feat(9.23, 45.53, { name: 'Sesto San Giovanni', county: 'Milano', countrycode: 'IT' }),
    feat(12.3, 46.7, { name: 'Sexten', county: 'Pusteria', countrycode: 'AT' }),
  ]);
  const r = await places.cities('sesto');
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].bbox, [9.2, 45.51, 9.26, 45.55]);
  assert.match(urls[0], /layer=city/);
});

test('indirizzi: il numero scritto esatto prima degli altri', async () => {
  const { places, urls } = fakePhoton([
    feat(9.18, 45.46, { street: 'Via Dante', housenumber: '38', postcode: '20123', city: 'Milano', type: 'house' }),
    feat(9.18, 45.46, { street: 'Via Dante', housenumber: '3', postcode: '20123', city: 'Milano', type: 'house' }),
    feat(9.18, 45.46, { name: 'Via Dante', osm_key: 'highway', postcode: '20123', city: 'Milano', type: 'street' }),
    feat(9.08, 45.51, { street: 'Via Dante', housenumber: '3', postcode: '20016', city: 'Pero', type: 'house' }),
  ]);
  const city = { name: 'Milano', province: 'Milano', lat: 45.46, lon: 9.19, bbox: [9.04, 45.38, 9.28, 45.54] as [number, number, number, number] };
  const r = await places.search('via dante 3', 'address', city);
  assert.equal(r[0].address, 'Via Dante 3, 20123 Milano');
  assert.ok(r.some((p) => p.number === null && p.street === 'Via Dante'));
  assert.ok(!r.some((p) => p.address.includes('Pero')), 'solo il comune scelto');
  assert.match(urls[0], /bbox=9\.04%2C45\.38/);
});

test('attività: nome e indirizzo trovato, solo negozi e servizi', async () => {
  const { places } = fakePhoton([
    feat(9.19, 45.47, { name: 'Farmacia Magrini', osm_key: 'amenity', osm_value: 'pharmacy', street: 'Corso Garibaldi', housenumber: '12', postcode: '20121', city: 'Milano' }),
    feat(9.19, 45.47, { name: 'Via Magrini', osm_key: 'highway', city: 'Milano' }),
  ]);
  const city = { name: 'Milano', province: null, lat: 45.46, lon: 9.19, bbox: [9.04, 45.38, 9.28, 45.54] as [number, number, number, number] };
  const r = await places.search('farmacia magrini', 'poi', city);
  assert.equal(r.length, 1);
  assert.equal(r[0].name, 'Farmacia Magrini');
  assert.equal(r[0].address, 'Corso Garibaldi 12, 20121 Milano');
  assert.equal(r[0].kind, 'pharmacy');
});
