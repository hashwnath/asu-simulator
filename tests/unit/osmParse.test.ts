import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS module (the build-time data baker)
import { normalizeOsm, parseHeight, parseOverpass, readLandmarkTable } from '../../scripts/fetch-campus-data.mjs';

// A tiny hand-written Overpass response shaped like the real API output, so the
// live-data path is exercised even though this environment can't reach Overpass.
const square = (lat: number, lon: number, d = 0.0002) => [
  { lat, lon }, { lat, lon: lon + d }, { lat: lat + d, lon: lon + d }, { lat: lat + d, lon }, { lat, lon },
];
const fixture = {
  elements: [
    { type: 'way', id: 1, tags: { building: 'university', name: 'Old Main', 'building:levels': '3' }, geometry: square(33.4215, -111.9329) },
    { type: 'way', id: 2, tags: { building: 'yes', height: '24 m' }, geometry: square(33.4200, -111.9300) },
    { type: 'way', id: 3, tags: { building: 'yes' }, geometry: square(33.4190, -111.9310, 0.00001) },
    { type: 'way', id: 4, tags: { highway: 'footway' }, geometry: [{ lat: 33.420, lon: -111.933 }, { lat: 33.421, lon: -111.933 }] },
    { type: 'way', id: 5, tags: { leisure: 'park', name: 'Hayden Lawn' }, geometry: square(33.4195, -111.9330, 0.0004) },
    { type: 'node', id: 6, lat: 33.4210, lon: -111.9334, tags: { natural: 'tree', genus: 'Washingtonia' } },
    { type: 'node', id: 7, lat: 33.4214, lon: -111.9328, tags: { amenity: 'fountain' } },
  ],
};

describe('OpenStreetMap parsing', () => {
  it('reads all 8 landmarks from the config table', () => {
    expect(readLandmarkTable().map((l: { id: string }) => l.id).sort()).toEqual(
      ['biodesign', 'fulton', 'gammage', 'hayden', 'memorialUnion', 'oldMain', 'palmWalk', 'stadium'],
    );
  });

  it('derives heights from levels x 3.8, explicit height, or an 11 m default', () => {
    expect(parseHeight({ 'building:levels': '3' })).toBeCloseTo(11.4);
    expect(parseHeight({ height: '24 m' })).toBeCloseTo(24);
    expect(parseHeight({})).toBe(11);
  });

  it('turns ways and nodes into buildings, paths, areas, trees and fountains', () => {
    const r = parseOverpass(fixture);
    expect(r.buildings).toHaveLength(2); // the 1 m² sliver is dropped
    const om = r.buildings.find((b: { name: string | null }) => b.name === 'Old Main');
    expect(om.landmark).toBe('oldMain');
    expect(r.paths).toHaveLength(1);
    expect(r.areas).toHaveLength(1);
    expect(r.trees[0].species).toBe('palm');
    expect(r.fountains).toHaveLength(1);
  });

  it('accepts a GeoJSON export (overpass-turbo Export > GeoJSON) the same as Overpass JSON', () => {
    const fc = {
      type: 'FeatureCollection',
      features: fixture.elements.map((e) => ({
        type: 'Feature', id: `${e.type}/${e.id}`, properties: { ...e.tags },
        geometry: e.type === 'node' ? { type: 'Point', coordinates: [e.lon, e.lat] }
          : e.tags?.highway ? { type: 'LineString', coordinates: e.geometry!.map((g) => [g.lon, g.lat]) }
          : { type: 'Polygon', coordinates: [e.geometry!.map((g) => [g.lon, g.lat])] },
      })),
    };
    const a = parseOverpass(fixture), b = parseOverpass(fc);
    expect(b.buildings.length).toBe(a.buildings.length);
    expect(b.buildings.find((x: { landmark: string }) => x.landmark === 'oldMain')).toBeTruthy();
    expect(b.paths.length).toBe(a.paths.length);
    expect(b.trees).toEqual(a.trees);
  });

  it('resolves node references when the export has no inline geometry', () => {
    const nodes: { type: string; id: number; lat: number; lon: number }[] = [];
    const ways = fixture.elements.filter((e) => e.type === 'way').map((e) => ({
      type: 'way', id: e.id, tags: e.tags,
      nodes: e.geometry!.map((g) => { const id = 1000 + nodes.length; nodes.push({ type: 'node', id, lat: g.lat, lon: g.lon }); return id; }),
    }));
    const refs = { elements: [...ways, ...nodes, ...fixture.elements.filter((e) => e.type === 'node')] };
    expect(normalizeOsm(refs).elements.find((e: { id: number }) => e.id === 1).geometry).toHaveLength(5);
    expect(parseOverpass(refs).buildings.length).toBe(parseOverpass(fixture).buildings.length);
  });
});
