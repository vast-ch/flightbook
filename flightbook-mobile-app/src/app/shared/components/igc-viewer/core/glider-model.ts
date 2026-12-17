/**
 * Procedurally built paraglider glTF (wing arc + lines + pilot), returned as a
 * data URI. Used when no `public/models/glider.glb` is provided.
 *
 * Geometry is authored in a flight frame (forward, left, up; metres, origin at
 * the pilot) and converted to glTF's convention as interpreted by Cesium
 * (+Z forward, +Y up, +X left).
 */

type Vec3 = [number, number, number];

interface Mesh {
  positions: number[];
  normals: number[];
  colors: number[];
  indices: number[];
}

const WING_ORANGE: Vec3 = [1.0, 0.42, 0.05];
const WING_YELLOW: Vec3 = [1.0, 0.82, 0.15];
const WING_TIP: Vec3 = [0.1, 0.2, 0.6];
const PILOT: Vec3 = [0.12, 0.12, 0.14];
const HELMET: Vec3 = [0.9, 0.1, 0.1];
const LINE: Vec3 = [0.85, 0.85, 0.85];

const LINE_LENGTH = 7.5; // arc radius = distance pilot → canopy
const ARC_HALF_ANGLE = (44 * Math.PI) / 180;
const CELLS = 13;
const ROOT_CHORD = 2.7;

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: Vec3): Vec3 => scale(a, 1 / Math.hypot(...a));
/** flight frame (forward, left, up) → glTF (x = left, y = up, z = forward) */
const toGltf = (v: Vec3): Vec3 => [v[1], v[2], v[0]];

/** Oriented box: centre + three orthonormal axes with half extents. */
function addBox(m: Mesh, center: Vec3, axes: [Vec3, Vec3, Vec3], half: Vec3, color: Vec3): void {
  const [a, b, c] = axes;
  const faces: [Vec3, Vec3, Vec3][] = [
    // normal axis, u axis, v axis (each scaled by half extents)
    [scale(a, half[0]), scale(b, half[1]), scale(c, half[2])],
    [scale(a, -half[0]), scale(c, half[2]), scale(b, half[1])],
    [scale(b, half[1]), scale(c, half[2]), scale(a, half[0])],
    [scale(b, -half[1]), scale(a, half[0]), scale(c, half[2])],
    [scale(c, half[2]), scale(a, half[0]), scale(b, half[1])],
    [scale(c, -half[2]), scale(b, half[1]), scale(a, half[0])],
  ];
  for (const [n, u, v] of faces) {
    const base = m.positions.length / 3;
    const fc = add(center, n);
    const corners: Vec3[] = [
      add(add(fc, scale(u, -1)), scale(v, -1)),
      add(add(fc, u), scale(v, -1)),
      add(add(fc, u), v),
      add(add(fc, scale(u, -1)), v),
    ];
    const normal = toGltf(norm(n));
    for (const p of corners) {
      m.positions.push(...toGltf(p));
      m.normals.push(...normal);
      m.colors.push(...color);
    }
    // winding: u × v must point along n for CCW front faces
    const flip = dot(cross(u, v), n) < 0;
    if (flip) m.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else m.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Thin box between two points (used for the lines). */
function addRod(m: Mesh, from: Vec3, to: Vec3, thickness: number, color: Vec3): void {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const len = Math.hypot(...d);
  const axis = norm(d);
  const side = norm(cross(axis, [1, 0, 0]));
  const third = cross(side, axis);
  addBox(m, add(from, scale(d, 0.5)), [axis, side, third], [len / 2, thickness, thickness], color);
}

export function buildGliderMesh(): Mesh {
  const m: Mesh = { positions: [], normals: [], colors: [], indices: [] };
  const step = (2 * ARC_HALF_ANGLE) / CELLS;
  const harness: Vec3 = [0, 0, 0.6];

  for (let i = 0; i < CELLS; i++) {
    const θ = -ARC_HALF_ANGLE + step * (i + 0.5);
    const outward: Vec3 = [0, Math.sin(θ), Math.cos(θ)]; // radial (left, up)
    const tangent: Vec3 = [0, Math.cos(θ), -Math.sin(θ)];
    const center: Vec3 = [0.3, LINE_LENGTH * Math.sin(θ), LINE_LENGTH * Math.cos(θ)];
    const taper = 1 - 0.45 * (Math.abs(θ) / ARC_HALF_ANGLE) ** 2;
    const tip = i === 0 || i === CELLS - 1;
    const color = tip ? WING_TIP : i % 2 === 0 ? WING_ORANGE : WING_YELLOW;
    addBox(
      m,
      center,
      [[1, 0, 0], outward, tangent],
      [(ROOT_CHORD * taper) / 2, 0.14 * taper + 0.04, (LINE_LENGTH * step * 1.02) / 2],
      color,
    );
    if (i % 3 === 0 || i === CELLS - 1) {
      const lower = add(center, scale(outward, -0.18));
      addRod(m, harness, add(lower, [0.6, 0, 0]), 0.03, LINE);
      addRod(m, harness, add(lower, [-0.6, 0, 0]), 0.03, LINE);
    }
  }

  // pilot in the harness: seat, torso, helmet
  addBox(m, [0, 0, 0.15], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [0.45, 0.25, 0.2], PILOT);
  addBox(m, [-0.15, 0, 0.6], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [0.17, 0.22, 0.32], PILOT);
  addBox(m, [-0.12, 0, 1.05], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [0.14, 0.13, 0.14], HELMET);
  return m;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/** Builds a self-contained glTF 2.0 (JSON + embedded buffer) as a data URI. */
export function buildGliderGltfDataUri(): string {
  const mesh = buildGliderMesh();
  const vertexCount = mesh.positions.length / 3;
  const pos = new Float32Array(mesh.positions);
  const nrm = new Float32Array(mesh.normals);
  const col = new Float32Array(mesh.colors);
  const idx = new Uint16Array(mesh.indices);

  const buffer = new Uint8Array(pos.byteLength + nrm.byteLength + col.byteLength + idx.byteLength);
  let offset = 0;
  const views = [pos, nrm, col, idx].map((arr) => {
    buffer.set(new Uint8Array(arr.buffer), offset);
    const view = { buffer: 0, byteOffset: offset, byteLength: arr.byteLength };
    offset += arr.byteLength;
    return view;
  });

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) {
    min[i % 3] = Math.min(min[i % 3]!, pos[i]!);
    max[i % 3] = Math.max(max[i % 3]!, pos[i]!);
  }

  const gltf = {
    asset: { version: '2.0', generator: 'igc-viewer glider-model.ts' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.7 },
        doubleSided: true,
      },
    ],
    buffers: [
      {
        byteLength: buffer.byteLength,
        uri: `data:application/octet-stream;base64,${toBase64(buffer)}`,
      },
    ],
    bufferViews: [
      { ...views[0], target: 34962 },
      { ...views[1], target: 34962 },
      { ...views[2], target: 34962 },
      { ...views[3], target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertexCount, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5126, count: vertexCount, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: vertexCount, type: 'VEC3' },
      { bufferView: 3, componentType: 5123, count: idx.length, type: 'SCALAR' },
    ],
  };
  return `data:model/gltf+json;base64,${btoa(JSON.stringify(gltf))}`;
}
