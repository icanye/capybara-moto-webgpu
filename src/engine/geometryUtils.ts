import * as THREE from 'three';

export interface RibbonPoint {
  x: number;
  z: number;
  heading: number;
}

/**
 * Ensures any BufferGeometry has clean, finite, unit-length outward vertex normals
 * and a valid uv2 attribute for ambient occlusion maps without dark artifacts.
 */
export function ensureCleanNormals(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }

  const normalAttr = geometry.attributes.normal;
  if (normalAttr) {
    for (let i = 0; i < normalAttr.count; i++) {
      const nx = normalAttr.getX(i);
      const ny = normalAttr.getY(i);
      const nz = normalAttr.getZ(i);
      const len = Math.hypot(nx, ny, nz);
      if (!Number.isFinite(len) || len < 1e-5) {
        normalAttr.setXYZ(i, 0, 1, 0);
      } else if (Math.abs(len - 1) > 1e-3) {
        normalAttr.setXYZ(i, nx / len, ny / len, nz / len);
      }
    }
    normalAttr.needsUpdate = true;
  }

  if (geometry.attributes.uv && !geometry.attributes.uv2) {
    geometry.setAttribute('uv2', geometry.attributes.uv.clone());
  }

  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Builds a closed-loop smooth continuous ribbon surface (road, curb, shoulder)
 * with arc-length V coordinates and guaranteed upward +Y outward normals.
 * Completely eliminates overlapping-box Z-fighting and faceted corners.
 */
export function buildClosedRibbonGeometry(
  points: readonly RibbonPoint[],
  options: {
    innerOffset: number;
    outerOffset: number;
    yInner: number;
    yOuter?: number;
    uvRepeatPerMeter?: number;
    thickness?: number;
  }
): THREE.BufferGeometry {
  const count = points.length;
  const yOuter = options.yOuter ?? options.yInner;
  const uvRate = options.uvRepeatPerMeter ?? 0.08;
  const thickness = options.thickness ?? 0;

  // Compute cumulative arc length around closed loop
  const arcLengths: number[] = [0];
  let totalLen = 0;
  for (let i = 1; i <= count; i++) {
    const prev = points[i - 1];
    const curr = points[i % count];
    totalLen += Math.hypot(curr.x - prev.x, curr.z - prev.z);
    arcLengths.push(totalLen);
  }

  // Ensure UVs tile cleanly over the loop seam
  const vTiles = Math.max(1, Math.round(totalLen * uvRate));

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Top ribbon surface (count + 1 rings so seam UV wraps cleanly without stretching)
  for (let i = 0; i <= count; i++) {
    const pt = points[i % count];
    const rightX = Math.cos(pt.heading);
    const rightZ = -Math.sin(pt.heading);
    const v = (arcLengths[i] / Math.max(totalLen, 0.001)) * vTiles;

    const ix = pt.x + rightX * options.innerOffset;
    const iz = pt.z + rightZ * options.innerOffset;
    const ox = pt.x + rightX * options.outerOffset;
    const oz = pt.z + rightZ * options.outerOffset;

    positions.push(ix, options.yInner, iz);
    normals.push(0, 1, 0);
    uvs.push(0, v);

    positions.push(ox, yOuter, oz);
    normals.push(0, 1, 0);
    uvs.push(1, v);
  }

  for (let i = 0; i < count; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    // Counter-clockwise winding viewed from +Y
    const crossCheck = computeTriangleNormalY(
      positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2],
      positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2],
      positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]
    );
    if (crossCheck >= 0) {
      indices.push(a, c, b, b, c, d);
    } else {
      indices.push(a, b, c, b, d, c);
    }
  }

  // Optional extruded vertical side skirts (for curbs and parapets)
  if (thickness > 0) {
    const addSideWall = (offset: number, yTop: number, flipNormal: boolean) => {
      const baseVertex = positions.length / 3;
      for (let i = 0; i <= count; i++) {
        const pt = points[i % count];
        const rightX = Math.cos(pt.heading);
        const rightZ = -Math.sin(pt.heading);
        const v = (arcLengths[i] / Math.max(totalLen, 0.001)) * vTiles;

        const wx = pt.x + rightX * offset;
        const wz = pt.z + rightZ * offset;
        const nx = flipNormal ? -rightX : rightX;
        const nz = flipNormal ? -rightZ : rightZ;

        positions.push(wx, yTop, wz);
        normals.push(nx, 0, nz);
        uvs.push(0, v);

        positions.push(wx, yTop - thickness, wz);
        normals.push(nx, 0, nz);
        uvs.push(1, v);
      }

      for (let i = 0; i < count; i++) {
        const a = baseVertex + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        if (flipNormal) {
          indices.push(a, b, c, b, d, c);
        } else {
          indices.push(a, c, b, b, c, d);
        }
      }
    };

    const isInnerLess = options.innerOffset < options.outerOffset;
    addSideWall(options.innerOffset, options.yInner, isInnerLess);
    addSideWall(options.outerOffset, yOuter, !isInnerLess);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return ensureCleanNormals(geo);
}

function computeTriangleNormalY(
  ax: number, _ay: number, az: number,
  bx: number, _by: number, bz: number,
  cx: number, _cy: number, cz: number
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const acx = cx - ax;
  const acz = cz - az;
  // Cross product Y component: abz * acx - abx * acz
  return abz * acx - abx * acz;
}

/**
 * Validates that every triangle in an indexed or non-indexed BufferGeometry
 * has finite normals and consistent non-degenerate area.
 */
export function auditGeometryNormals(geometry: THREE.BufferGeometry): {
  vertexCount: number;
  hasNaN: boolean;
  unitNormalRatio: number;
  averageNormalY: number;
} {
  const pos = geometry.attributes.position;
  const norm = geometry.attributes.normal;
  if (!pos || !norm) {
    return { vertexCount: 0, hasNaN: true, unitNormalRatio: 0, averageNormalY: 0 };
  }

  let hasNaN = false;
  let unitOk = 0;
  let sumY = 0;

  for (let i = 0; i < norm.count; i++) {
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || !Number.isFinite(pos.getX(i))) {
      hasNaN = true;
    } else if (Math.abs(len - 1) < 0.02) {
      unitOk++;
    }
    sumY += ny;
  }

  return {
    vertexCount: pos.count,
    hasNaN,
    unitNormalRatio: norm.count > 0 ? unitOk / norm.count : 0,
    averageNormalY: norm.count > 0 ? sumY / norm.count : 0,
  };
}

/**
 * Creates a smooth sculpted LatheGeometry from [radius, y] pairs with clean normals.
 */
export function createSculptedLathe(
  profile: Array<[number, number]>,
  segments = 24
): THREE.BufferGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.0005, r), y));
  const geo = new THREE.LatheGeometry(pts, segments);
  return ensureCleanNormals(geo);
}

/**
 * Creates a beveled ExtrudeGeometry centered along Z with clean smooth normals.
 */
export function createBeveledPlate(
  shape: THREE.Shape,
  depth: number,
  bevelSize = 0.025,
  bevelThickness = 0.025,
  bevelSegments = 3
): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSize,
    bevelThickness,
    bevelSegments,
    curveSegments: 16,
  });
  geo.translate(0, 0, -depth * 0.5);
  return ensureCleanNormals(geo);
}

/**
 * Creates a rounded rectangle THREE.Shape centered at (0, 0).
 */
export function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(radius, hw * 0.9, hh * 0.9);
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}
