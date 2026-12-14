import type { CityPlace, Place } from '../../shared/types.ts';

/**
 * Searching Italian towns, addresses and businesses, for the task form's autocomplete. Behind this
 * interface so the provider can change (Photon today; Google Places if OpenStreetMap's coverage of
 * shops turns out too thin) without touching the app.
 */
export interface PlacesProvider {
  cities(q: string): Promise<CityPlace[]>;
  /** Addresses (`address`) or businesses by name (`poi`) inside a town's area. */
  search(q: string, kind: 'address' | 'poi', city: CityPlace): Promise<Place[]>;
}

/** Italy's bounding box: towns are looked up only here. */
const ITALY_BBOX = '6.6,35.4,18.6,47.1';
const POI_TAGS = ['shop', 'amenity', 'healthcare', 'craft', 'office', 'tourism', 'leisure'];

type PhotonFeature = {
  geometry: { coordinates: [number, number] };
  properties: Record<string, unknown> & { extent?: [number, number, number, number] };
};

const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** "Via Dante 3, 20123 Milano": street and number, then postcode and town. */
export function formatAddress(p: Record<string, unknown>): string {
  const street = [s(p.street), s(p.housenumber)].filter(Boolean).join(' ');
  const town = [s(p.postcode), s(p.city) ?? s(p.town) ?? s(p.village) ?? s(p.name)].filter(Boolean).join(' ');
  return [street, town].filter(Boolean).join(', ');
}

/** One Photon feature as a town; null if it isn't one in Italy. */
export function toCity(f: PhotonFeature): CityPlace | null {
  const p = f.properties;
  const name = s(p.name);
  if (!name || p.countrycode !== 'IT') return null;
  const [lon, lat] = f.geometry.coordinates;
  // Photon's extent: [minLon, maxLat, maxLon, minLat]. A town without one gets ~5 km around its centre.
  const e = p.extent;
  const bbox: [number, number, number, number] = e ? [e[0], e[3], e[2], e[1]] : [lon - 0.06, lat - 0.045, lon + 0.06, lat + 0.045];
  return { name, province: s(p.county) ?? s(p.state) ?? null, lat, lon, bbox };
}

/** One Photon feature as an address or a business. */
export function toPlace(f: PhotonFeature, kind: 'address' | 'poi'): Place | null {
  const p = f.properties;
  const [lon, lat] = f.geometry.coordinates;
  const address = formatAddress(p);
  if (kind === 'address') {
    const street = s(p.street) ?? (p.osm_key === 'highway' || p.type === 'street' ? s(p.name) : undefined);
    if (!street) return null;
    const number = s(p.housenumber) ?? null;
    const town = [s(p.postcode), s(p.city)].filter(Boolean).join(' ');
    return { name: null, street, number, address: [number ? `${street} ${number}` : street, town].filter(Boolean).join(', '), lat, lon };
  }
  const name = s(p.name);
  if (!name || !POI_TAGS.includes(String(p.osm_key))) return null;
  return { name, street: s(p.street) ?? null, number: s(p.housenumber) ?? null, address, lat, lon, kind: s(p.osm_value) ?? null };
}

/**
 * Photon (photon.komoot.io), built on OpenStreetMap: free and keyless. The public server is for fair
 * use; for production set PHOTON_URL to an instance of our own, or switch provider.
 */
export function createPhotonPlaces(opts: { baseUrl?: string; fetch?: typeof fetch } = {}): PlacesProvider {
  const base = (opts.baseUrl || process.env.PHOTON_URL || 'https://photon.komoot.io').replace(/\/$/, '');
  const doFetch = opts.fetch ?? fetch;
  // Same query, same answer: kept a day, so typing back and forth doesn't call Photon again.
  const cache = new Map<string, { at: number; features: PhotonFeature[] }>();

  const get = async (params: [string, string][]): Promise<PhotonFeature[]> => {
    const url = `${base}/api/?${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < 86_400_000) return hit.features;
    const res = await doFetch(url, { headers: { 'User-Agent': 'Runner/0.1' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`Photon ${res.status}`);
    const features = ((await res.json()) as { features?: PhotonFeature[] }).features ?? [];
    if (cache.size > 1000) cache.clear();
    cache.set(url, { at: Date.now(), features });
    return features;
  };

  return {
    async cities(q) {
      const fs = await get([['q', q], ['limit', '10'], ['layer', 'city'], ['bbox', ITALY_BBOX]]);
      const out: CityPlace[] = [];
      for (const f of fs) {
        const c = toCity(f);
        if (c && !out.some((o) => o.name === c.name && o.province === c.province)) out.push(c);
      }
      return out.slice(0, 6);
    },
    async search(q, kind, city) {
      const params: [string, string][] = [['q', q], ['limit', '15'], ['bbox', city.bbox.join(',')], ['lat', String(city.lat)], ['lon', String(city.lon)]];
      if (kind === 'address') params.push(['layer', 'house'], ['layer', 'street']);
      else for (const t of POI_TAGS) params.push(['osm_tag', t]);
      const fs = await get(params);
      const typedNumber = /\b(\d+[a-z]?)\s*$/i.exec(q)?.[1]?.toLowerCase();
      const out: Place[] = [];
      const town = city.name.trim().toLowerCase();
      for (const f of fs) {
        // The box around a town also covers bits of its neighbours: only the chosen town's results.
        const fTown = s(f.properties.city)?.toLowerCase();
        if (town && fTown && fTown !== town) continue;
        const p = toPlace(f, kind);
        if (!p || out.some((o) => o.address === p.address && o.name === p.name)) continue;
        // A long street has several postcodes: as a street (no number yet) it is one suggestion.
        if (kind === 'address' && !p.number && out.some((o) => !o.number && o.street === p.street)) continue;
        out.push(p);
      }
      // Photon also matches "3" with "38" or "3/b": with a number typed, the exact one first.
      if (typedNumber) out.sort((a, b) => Number(b.number?.toLowerCase() === typedNumber) - Number(a.number?.toLowerCase() === typedNumber));
      return out.slice(0, 6);
    },
  };
}
