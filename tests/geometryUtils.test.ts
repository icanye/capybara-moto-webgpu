import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  auditGeometryNormals,
  buildClosedRibbonGeometry,
  createBeveledPlate,
  createRoundedRectShape,
  createSculptedLathe,
  ensureCleanNormals,
  type RibbonPoint,
} from '../src/engine/geometryUtils';

function sampleCircleTrack(count: number, radius = 50): RibbonPoint[] {
  const pts: RibbonPoint[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    const nextA = ((i + 1) / count) * Math.PI * 2;
    const nx = Math.cos(nextA) * radius;
    const nz = Math.sin(nextA) * radius;
    pts.push({ x, z, heading: Math.atan2(nx - x, nz - z) });
  }
  return pts;
}

describe('geometryUtils — Clean Normals & Continuous Spline Extrusions', () => {
  it('produces continuous upward normals without NaNs for closed road ribbons', () => {
    const pts = sampleCircleTrack(64, 80);
    const roadGeo = buildClosedRibbonGeometry(pts, {
      innerOffset: -9,
      outerOffset: 9,
      yInner: 0.04,
      uvRepeatPerMeter: 0.08,
    });

    const audit = auditGeometryNormals(roadGeo);
    expect(audit.hasNaN).toBe(false);
    expect(audit.vertexCount).toBeGreaterThanOrEqual(128);
    expect(audit.unitNormalRatio).toBeGreaterThan(0.99);
    expect(audit.averageNormalY).toBeGreaterThan(0.98);
    expect(roadGeo.attributes.uv2).toBeDefined();
    roadGeo.dispose();
  });

  it('supports thick coastal seawall extrusions with clean unit normals', () => {
    const pts = sampleCircleTrack(48, 80);
    const wallGeo = buildClosedRibbonGeometry(pts, {
      innerOffset: 9.5,
      outerOffset: 10.3,
      yInner: 0.95,
      thickness: 1.0,
      uvRepeatPerMeter: 0.25,
    });

    const audit = auditGeometryNormals(wallGeo);
    expect(audit.hasNaN).toBe(false);
    expect(audit.unitNormalRatio).toBeGreaterThan(0.99);
    wallGeo.dispose();
  });

  it('outputs clean finite normals for sculpted lathes, beveled plates, and repairs NaN normals', () => {
    const lathe = createSculptedLathe(
      [
        [0.01, 0],
        [0.3, 0.2],
        [0.25, 0.7],
        [0.01, 0.9],
      ],
      20
    );
    const latheAudit = auditGeometryNormals(lathe);
    expect(latheAudit.hasNaN).toBe(false);
    expect(latheAudit.unitNormalRatio).toBeGreaterThan(0.99);

    const shape = createRoundedRectShape(0.8, 0.5, 0.12);
    const plate = createBeveledPlate(shape, 0.2, 0.03, 0.03, 3);
    const plateAudit = auditGeometryNormals(plate);
    expect(plateAudit.hasNaN).toBe(false);
    expect(plateAudit.unitNormalRatio).toBeGreaterThan(0.99);

    const broken = new THREE.BoxGeometry(1, 1, 1);
    broken.attributes.normal.setXYZ(0, Number.NaN, 0, 0);
    ensureCleanNormals(broken);
    const fixedAudit = auditGeometryNormals(broken);
    expect(fixedAudit.hasNaN).toBe(false);
    expect(fixedAudit.unitNormalRatio).toBeGreaterThan(0.99);

    lathe.dispose();
    plate.dispose();
    broken.dispose();
  });
});
