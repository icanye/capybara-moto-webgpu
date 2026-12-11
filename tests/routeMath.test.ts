import { describe, expect, it } from 'vitest';
import {
  computePurePursuitSteer,
  findClosestRouteT,
  sampleRouteOutline,
  sampleRoutePoint,
} from '../src/engine/routeMath';
import type { MapRouteId } from '../src/types';

describe('routeMath — 3 Island Routes & Pure Pursuit Tracking', () => {
  const routes: MapRouteId[] = ['coast_loop', 's_bay_circuit', 'skyline_causeway'];

  it('samples smooth closed outlines and outward normals for all 3 routes', () => {
    for (const r of routes) {
      const outline = sampleRouteOutline(r, 64);
      expect(outline).toHaveLength(64);
      const p0 = sampleRoutePoint(r, 0);
      const p1 = sampleRoutePoint(r, 1);
      expect(Math.hypot(p0.x - p1.x, p0.z - p1.z)).toBeLessThan(0.001);
      expect(Math.hypot(p0.rightX, p0.rightZ)).toBeCloseTo(1, 4);
    }
  });

  it('projects points accurately onto non-convex S-curves and steers smoothly forward around a full lap', () => {
    for (const r of routes) {
      const start = sampleRoutePoint(r, 0);
      let x = start.x + start.rightX * 1.5;
      let z = start.z + start.rightZ * 1.5;
      let heading = start.heading;
      let hintT = 0;
      let totalForwardDelta = 0;
      let maxOffsetFromCenter = 0;

      // Simulate 450 steps at 24 m/s (roughly a full island cruise)
      const dt = 0.05;
      const speed = 24;
      for (let step = 0; step < 450; step++) {
        const res = computePurePursuitSteer(r, x, z, heading, 1.5, 0.032, hintT);
        let deltaT = res.closestT - hintT;
        if (deltaT < -0.5) deltaT += 1;
        if (deltaT > 0.5) deltaT -= 1;
        totalForwardDelta += deltaT;
        hintT = res.closestT;

        heading -= res.steer * 2.35 * dt;
        x += Math.sin(heading) * speed * dt;
        z += Math.cos(heading) * speed * dt;

        const proj = findClosestRouteT(r, x, z, hintT);
        maxOffsetFromCenter = Math.max(maxOffsetFromCenter, Math.abs(proj.signedOffset));
      }

      // Must advance continuously forward (> 0.65 laps) and never slam outside the 9m track half-width!
      expect(totalForwardDelta).toBeGreaterThan(0.65);
      expect(maxOffsetFromCenter).toBeLessThan(6.5);
    }
  });
});
