import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateDistanceMeters } from '../shared/geoMath.ts';

test('Haversine distance calculation behaves correctly', () => {
  // 1. Same point is 0 meters
  const zeroDist = calculateDistanceMeters(24.7136, 46.6753, 24.7136, 46.6753);
  assert.equal(Math.round(zeroDist), 0);

  // 2. Small step of ~0.0009 degrees latitude is ~100 meters
  // 1 deg latitude ≈ 111,139 meters. 100m ≈ 0.0009 deg
  const hundredMeters = calculateDistanceMeters(24.7136, 46.6753, 24.7145, 46.6753);
  assert.ok(hundredMeters >= 95 && hundredMeters <= 105, `Expected ~100m, got ${hundredMeters}`);

  // 3. Known distance between London (51.5074, -0.1278) and Paris (48.8566, 2.3522) ≈ 343-344 km
  const londonParis = calculateDistanceMeters(51.5074, -0.1278, 48.8566, 2.3522);
  const km = Math.round(londonParis / 1000);
  assert.ok(km >= 340 && km <= 346, `Expected ~343km, got ${km}km`);
});

test('Geofence enforcement logic correctly detects inside vs outside range', () => {
  const storeLat = 24.7136;
  const storeLng = 46.6753;
  const radius = 100; // 100m limit

  // Employee 40m away (inside)
  const insideLat = 24.71396;
  const insideLng = 46.6753;
  const insideDist = Math.round(calculateDistanceMeters(storeLat, storeLng, insideLat, insideLng));
  assert.ok(insideDist <= radius, `Should be inside radius: ${insideDist} <= ${radius}`);

  // Employee 300m away (at home / outside)
  const outsideLat = 24.7163;
  const outsideLng = 46.6753;
  const outsideDist = Math.round(calculateDistanceMeters(storeLat, storeLng, outsideLat, outsideLng));
  assert.ok(outsideDist > radius, `Should be outside radius: ${outsideDist} > ${radius}`);
});
