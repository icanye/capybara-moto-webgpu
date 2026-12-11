import type { MapRouteId } from '../types';

export interface RouteSample {
  x: number;
  z: number;
  heading: number;
  /** Outward (ocean-side right) unit normal X */
  rightX: number;
  /** Outward (ocean-side right) unit normal Z */
  rightZ: number;
}

/**
 * Pure closed-loop parametric spline generator for the 3 selectable coastal island routes.
 * Parameter t in [0, 1) advances consistently in the forward riding direction (+Z at t=0),
 * with +right always pointing outward toward the open ocean horizon.
 */
export function evaluateRouteXZ(routeId: MapRouteId, t: number): { x: number; z: number } {
  const u = ((t % 1) + 1) % 1;
  const a = u * Math.PI * 2;

  if (routeId === 's_bay_circuit') {
    // Dramatic Crescent Bay S-Curve Circuit with flowing coastal chicanes
    const rMod = 1 + 0.22 * Math.sin(a * 2 - 0.35) + 0.14 * Math.cos(a * 3 + 0.4);
    const x = Math.cos(a) * 112 * rMod + Math.sin(a * 2) * 18;
    const z = Math.sin(a) * 86 * (1 + 0.12 * Math.cos(a * 2));
    return { x, z };
  }

  if (routeId === 'skyline_causeway') {
    // Long exhilarating ocean causeway straights + sculpted peninsula hairpins (superellipse)
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.72);
    const sz = Math.sign(sa) * Math.pow(Math.abs(sa), 0.78);
    const wave = Math.sin(a * 4) * 5.5;
    const x = sx * 134 + wave;
    const z = sz * 82;
    return { x, z };
  }

  // Default: Golden Coast Loop (sweeping panoramic ocean-edge highway)
  const mod = 1 + 0.1 * Math.sin(a * 2);
  const x = Math.cos(a) * 115 * mod;
  const z = Math.sin(a) * 78;
  return { x, z };
}

export function sampleRoutePoint(routeId: MapRouteId, t: number): RouteSample {
  const p = evaluateRouteXZ(routeId, t);
  const eps = 0.0015;
  const next = evaluateRouteXZ(routeId, t + eps);
  const dx = next.x - p.x;
  const dz = next.z - p.z;
  const heading = Math.atan2(dx, dz);
  // Forward = (sin(heading), cos(heading)), Outward Right = (cos(heading), -sin(heading))
  return {
    x: p.x,
    z: p.z,
    heading,
    rightX: Math.cos(heading),
    rightZ: -Math.sin(heading),
  };
}

/**
 * Generates an evenly sampled closed outline polyline for minimap and track geometry.
 */
export function sampleRouteOutline(routeId: MapRouteId, count = 64): Array<{ x: number; z: number }> {
  const pts: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < count; i++) {
    pts.push(evaluateRouteXZ(routeId, i / count));
  }
  return pts;
}

/**
 * Finds the closest parameter t in [0, 1) on a closed non-convex route to world point (x, z),
 * using coarse scan (or local window around hintT) followed by golden-section refinement.
 */
export function findClosestRouteT(
  routeId: MapRouteId,
  x: number,
  z: number,
  hintT?: number
): { t: number; point: RouteSample; signedOffset: number; dist: number } {
  let bestT = 0;
  let bestD2 = Infinity;

  if (hintT !== undefined) {
    // Fast local window search around previous parameter (+/- 10% of track)
    const steps = 24;
    for (let i = -steps; i <= steps; i++) {
      const candidateT = (((hintT + (i / steps) * 0.1) % 1) + 1) % 1;
      const p = evaluateRouteXZ(routeId, candidateT);
      const d2 = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestT = candidateT;
      }
    }
  }

  // Fallback global search if no hint or far from hint
  if (hintT === undefined || bestD2 > 48 * 48) {
    const coarse = 72;
    for (let i = 0; i < coarse; i++) {
      const candidateT = i / coarse;
      const p = evaluateRouteXZ(routeId, candidateT);
      const d2 = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestT = candidateT;
      }
    }
  }

  // 2-stage local refinement for smooth sub-centimeter centerline projection
  let span = 1 / 72;
  for (let pass = 0; pass < 3; pass++) {
    const step = span / 4;
    let localBestT = bestT;
    for (let k = -4; k <= 4; k++) {
      const ct = (((bestT + k * step) % 1) + 1) % 1;
      const p = evaluateRouteXZ(routeId, ct);
      const d2 = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
      if (d2 < bestD2) {
        bestD2 = d2;
        localBestT = ct;
      }
    }
    bestT = localBestT;
    span = step * 1.5;
  }

  const point = sampleRoutePoint(routeId, bestT);
  const dx = x - point.x;
  const dz = z - point.z;
  const signedOffset = dx * point.rightX + dz * point.rightZ;
  return {
    t: bestT,
    point,
    signedOffset,
    dist: Math.sqrt(bestD2),
  };
}

/**
 * Computes rock-solid Pure Pursuit steering along a closed spline route in the +t direction.
 * Never stalls at waypoints and smoothly tracks sweeping curves & S-bends!
 */
export function computePurePursuitSteer(
  routeId: MapRouteId,
  x: number,
  z: number,
  heading: number,
  laneOffset: number,
  lookaheadT = 0.032,
  hintT?: number
): { steer: number; closestT: number; headingError: number } {
  const closest = findClosestRouteT(routeId, x, z, hintT);
  const targetT = (((closest.t + lookaheadT) % 1) + 1) % 1;
  const lookPt = sampleRoutePoint(routeId, targetT);

  const targetX = lookPt.x + lookPt.rightX * laneOffset;
  const targetZ = lookPt.z + lookPt.rightZ * laneOffset;

  const desiredHeading = Math.atan2(targetX - x, targetZ - z);
  let diff = desiredHeading - heading;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;

  // Vehicle physics uses heading -= steer * turnRate * dt, so positive diff requires negative steer
  const steer = Math.max(-1, Math.min(1, -diff * 1.75));
  return {
    steer,
    closestT: closest.t,
    headingError: diff,
  };
}
