import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script without types
import { lanesPerDirection, maxspeedMs, parseCsv, pickServiceDay, parseLifeOsm } from '../../scripts/fetch-city-life.mjs';

describe('city life baker', () => {
  it('splits two-way lane counts per direction and keeps one-way totals', () => {
    expect(lanesPerDirection({ highway: 'primary', lanes: '6' }, false)).toBe(3);
    expect(lanesPerDirection({ highway: 'secondary', lanes: '3' }, true)).toBe(3);
    expect(lanesPerDirection({ highway: 'residential' }, false)).toBe(1);
    expect(lanesPerDirection({ highway: 'primary', lanes: '5', 'lanes:forward': '2' }, false)).toBe(2);
  });
  it('reads US maxspeed as mph unless km/h is given', () => {
    expect(maxspeedMs('35 mph')).toBeCloseTo(15.6, 1);
    expect(maxspeedMs('25')).toBeCloseTo(11.2, 1);
    expect(maxspeedMs('50 km/h')).toBeCloseTo(13.9, 1);
    expect(maxspeedMs(undefined)).toBeNull();
  });
  it('parses quoted CSV with commas and BOM', () => {
    const rows = parseCsv('﻿a,b,c\n1,"x, y",3\r\n4,"say ""hi""",6\n');
    expect(rows).toEqual([{ a: '1', b: 'x, y', c: '3' }, { a: '4', b: 'say "hi"', c: '6' }]);
  });
  it('picks a Wednesday with service and applies calendar_dates exceptions', () => {
    const cal = [{ service_id: 'WK', wednesday: '1', start_date: '20261201', end_date: '20270301' }, { service_id: 'SA', wednesday: '0', start_date: '20261201', end_date: '20270301' }];
    const r = pickServiceDay(cal, [{ service_id: 'WK', date: '20261216', exception_type: '2' }, { service_id: 'HOL', date: '20261216', exception_type: '1' }], new Date(Date.UTC(2026, 11, 14)));
    expect(r.day).toBe('20261216');
    expect([...r.ids]).toEqual(['HOL']);
  });
  it('turns OSM ways into roads, rail, signals and named stops in local metres', () => {
    const g = (lat: number, lon: number) => ({ lat, lon });
    const json = { elements: [
      { type: 'way', id: 1, tags: { highway: 'primary', lanes: '4', oneway: 'no', name: 'University Drive' }, geometry: [g(33.4212, -111.938), g(33.4212, -111.928)] },
      { type: 'way', id: 2, tags: { railway: 'light_rail', bridge: 'yes' }, geometry: [g(33.425, -111.936), g(33.425, -111.93)] },
      { type: 'node', id: 3, lat: 33.4212, lon: -111.9332, tags: { highway: 'traffic_signals' } },
      { type: 'node', id: 4, lat: 33.4251, lon: -111.932, tags: { railway: 'station', name: 'Veterans Way/College Ave' } },
    ] };
    const r = parseLifeOsm(json);
    expect(r.roads).toHaveLength(1);
    expect(r.roads[0].lanes).toBe(2);
    expect(r.rail[0].bridge).toBe(true);
    expect(r.signals[0][0]).toBeCloseTo(0, 0);
    expect(r.stops[0].mode).toBe('light_rail');
  });
});
