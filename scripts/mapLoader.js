import * as THREE from 'three';

/**
 * Fetches the list of available courses from maps/index.json.
 * @returns {Promise<Array<{id: string, name: string, file: string}>>}
 */
export async function fetchMapIndex() {
  const res = await fetch('maps/index.json');
  if (!res.ok) {
    throw new Error(`Failed to load maps/index.json (${res.status})`);
  }
  return res.json();
}

/**
 * Generates a tileable asphalt road texture with center dashed line and side stripes.
 */
function createRoadTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  // Asphalt base
  ctx.fillStyle = '#2c2f36';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle grain
  for (let i = 0; i < 4000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 35 + Math.floor(Math.random() * 25);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Outer white lines
  ctx.fillStyle = '#e8ecf0';
  ctx.fillRect(18, 0, 10, 512);
  ctx.fillRect(484, 0, 10, 512);

  // Center dashed line
  ctx.fillStyle = '#f5c542';
  for (let y = 0; y < 512; y += 64) {
    ctx.fillRect(252, y + 8, 8, 36);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * Generates a red/white curb texture.
 */
function createCurbTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  for (let y = 0; y < 256; y += 64) {
    ctx.fillStyle = (y / 64) % 2 === 0 ? '#d93829' : '#f2f2f2';
    ctx.fillRect(0, y, 64, 64);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Builds a ribbon BufferGeometry along sampled curve points.
 */
function buildRibbonGeometry(samples, halfWidthInner, halfWidthOuter, yOffset, closed, uvScaleU = 1, uvScaleV = 0.08) {
  const count = samples.length;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= count; i++) {
    const sample = samples[i % count];
    if (!closed && i === count) break;

    const pInner = sample.point.clone().addScaledVector(sample.right, halfWidthInner);
    const pOuter = sample.point.clone().addScaledVector(sample.right, halfWidthOuter);
    pInner.y += yOffset;
    pOuter.y += yOffset;

    positions.push(pInner.x, pInner.y, pInner.z);
    positions.push(pOuter.x, pOuter.y, pOuter.z);

    const v = sample.distance * uvScaleV;
    uvs.push(0, v);
    uvs.push(uvScaleU, v);
  }

  const vertRows = closed ? count + 1 : count;
  for (let i = 0; i < vertRows - 1; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    indices.push(a, c, b);
    indices.push(b, c, d);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Creates a start/finish gate arch at the start sample.
 */
function createStartGate(sample, trackWidth) {
  const gateGroup = new THREE.Group();
  gateGroup.position.copy(sample.point);

  const yaw = Math.atan2(sample.tangent.x, sample.tangent.z);
  gateGroup.rotation.y = yaw;

  const halfW = trackWidth * 0.5 + 1.2;
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0xdfe4ea, roughness: 0.5 });
  const pillarGeo = new THREE.BoxGeometry(0.8, 6.5, 0.8);

  const leftPillar = new THREE.Mesh(pillarGeo, pillarMat);
  leftPillar.position.set(-halfW, 3.25, 0);
  leftPillar.castShadow = true;

  const rightPillar = new THREE.Mesh(pillarGeo, pillarMat);
  rightPillar.position.set(halfW, 3.25, 0);
  rightPillar.castShadow = true;

  // Checkerboard banner
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const size = 16;
  for (let y = 0; y < 64; y += size) {
    for (let x = 0; x < 256; x += size) {
      ctx.fillStyle = ((x / size + y / size) % 2 === 0) ? '#ffffff' : '#181818';
      ctx.fillRect(x, y, size, size);
    }
  }
  const bannerTex = new THREE.CanvasTexture(canvas);
  bannerTex.colorSpace = THREE.SRGBColorSpace;

  const bannerGeo = new THREE.BoxGeometry(halfW * 2 + 0.8, 1.5, 0.6);
  const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.4 });
  const banner = new THREE.Mesh(bannerGeo, bannerMat);
  banner.position.set(0, 6.2, 0);
  banner.castShadow = true;

  gateGroup.add(leftPillar, rightPillar, banner);
  return gateGroup;
}

/**
 * Smoothstep interpolation between edge0 and edge1.
 */
function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Builds a terrain height query function using a 2D spatial grid over all road
 * samples so large tracks never suffer from downsampling gaps.
 */
function createTerrainHeightFn(samples, trackWidth) {
  const halfW = trackWidth * 0.5;
  const cellSize = 40;
  const grid = new Map();

  for (let i = 0; i < samples.length; i++) {
    const p = samples[i].point;
    const cx = Math.floor(p.x / cellSize);
    const cz = Math.floor(p.z / cellSize);
    const key = `${cx},${cz}`;
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(p);
  }

  return function getTerrainHeight(x, z) {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);

    let bestDistSq = Infinity;
    let bestY = 0;

    // Search 3x3 cells around (x, z) first
    for (let dxCell = -2; dxCell <= 2; dxCell++) {
      for (let dzCell = -2; dzCell <= 2; dzCell++) {
        const bucket = grid.get(`${cx + dxCell},${cz + dzCell}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const p = bucket[i];
          const dx = x - p.x;
          const dz = z - p.z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestY = p.y;
          }
        }
      }
    }

    const dist = bestDistSq === Infinity ? 999 : Math.sqrt(bestDistSq);

    // Gentle rolling hills well outside the road + curb
    const hill =
      (Math.sin(x * 0.018) * Math.cos(z * 0.018) * 3.5 +
        Math.sin(x * 0.045 + z * 0.032) * 1.4) *
      smoothstep(halfW + 6.0, halfW + 40.0, dist);

    // Keep terrain strictly below the road surface near the track
    const roadInfluence = 1 - smoothstep(halfW + 6.0, halfW + 80.0, dist);
    const roadBaseY = bestY - 0.25;

    return roadBaseY * roadInfluence + hill;
  };
}

/**
 * Generates a subdivided terrain mesh sized to cover the entire track bounds.
 */
function createTerrainMesh(samples, getTerrainHeight, groundColor) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < samples.length; i++) {
    const p = samples[i].point;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  const padding = 280;
  const width = Math.max(900, maxX - minX + padding * 2);
  const depth = Math.max(900, maxZ - minZ + padding * 2);
  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;

  const segX = Math.min(240, Math.max(120, Math.round(width / 10)));
  const segZ = Math.min(240, Math.max(120, Math.round(depth / 10)));

  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const worldX = pos.getX(i) + centerX;
    const worldZ = pos.getZ(i) + centerZ;
    pos.setXYZ(i, worldX, getTerrainHeight(worldX, worldZ), worldZ);
  }

  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    color: groundColor,
    roughness: 0.95,
    metalness: 0.02
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Creates simple procedural decorations from JSON definitions.
 */
function createDecoration(item, getTerrainHeight) {
  const x = item.x || 0;
  const z = item.z || 0;
  const y = item.y !== undefined && item.y !== 0 ? item.y : getTerrainHeight(x, z);

  if (item.type === 'tree') {
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.6, 3.2, 8),
      new THREE.MeshStandardMaterial({ color: 0x6e4726, roughness: 0.9 })
    );
    trunk.position.y = 1.6;
    trunk.castShadow = true;

    const foliage = new THREE.Mesh(
      new THREE.ConeGeometry(2.6, 6.5, 8),
      new THREE.MeshStandardMaterial({ color: 0x265c2b, roughness: 0.8 })
    );
    foliage.position.y = 5.6;
    foliage.castShadow = true;

    tree.add(trunk, foliage);
    tree.position.set(x, y, z);
    return tree;
  }

  // Default: pillar / landmark
  const pillar = new THREE.Mesh(
    new THREE.BoxGeometry(3, 9, 3),
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.6 })
  );
  pillar.position.set(x, y + 4.5, z);
  pillar.castShadow = true;
  pillar.receiveShadow = true;
  return pillar;
}

/**
 * Fetches a course JSON file and constructs the 3D track + spatial lookup samples.
 * @param {string} url
 */
export async function loadMapFromJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load map ${url} (${res.status})`);
  }
  const data = await res.json();

  const controlPoints = (data.points || []).map(
    (p) => new THREE.Vector3(p.x, p.y || 0, p.z)
  );
  if (controlPoints.length < 3) {
    throw new Error(`Map ${url} needs at least 3 control points.`);
  }

  const closed = data.closed !== false;
  const trackWidth = data.trackWidth || 14;
  const curve = new THREE.CatmullRomCurve3(controlPoints, closed, 'catmullrom', 0.5);

  const approxLength = curve.getLength();
  const sampleCount = Math.max(400, Math.min(2400, Math.round(approxLength / 2.5)));
  const samples = [];
  const up = new THREE.Vector3(0, 1, 0);
  let totalLength = 0;
  let prevPoint = null;

  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleCount;
    const point = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const right = new THREE.Vector3().crossVectors(up, tangent).normalize();

    if (prevPoint) {
      totalLength += point.distanceTo(prevPoint);
    }
    prevPoint = point.clone();

    samples.push({
      t,
      point,
      tangent,
      right,
      distance: totalLength
    });
  }

  const group = new THREE.Group();
  const halfW = trackWidth * 0.5;
  const getTerrainHeight = createTerrainHeightFn(samples, trackWidth);

  // Terrain mesh conforming to road elevation
  const groundColor = data.environment?.groundColor || '#3a7d44';
  group.add(createTerrainMesh(samples, getTerrainHeight, groundColor));

  // Road surface
  const roadTex = createRoadTexture();
  const roadGeo = buildRibbonGeometry(samples, -halfW, halfW, 0.02, closed, 1, 0.06);
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: 0.85,
    side: THREE.DoubleSide
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // Curbs on both sides
  const curbTex = createCurbTexture();
  const curbMat = new THREE.MeshStandardMaterial({
    map: curbTex,
    roughness: 0.7,
    side: THREE.DoubleSide
  });
  const leftCurbGeo = buildRibbonGeometry(samples, halfW, halfW + 0.9, 0.04, closed, 1, 0.15);
  const rightCurbGeo = buildRibbonGeometry(samples, -halfW - 0.9, -halfW, 0.04, closed, 1, 0.15);
  const leftCurb = new THREE.Mesh(leftCurbGeo, curbMat);
  const rightCurb = new THREE.Mesh(rightCurbGeo, curbMat);
  leftCurb.receiveShadow = true;
  rightCurb.receiveShadow = true;
  group.add(leftCurb, rightCurb);

  // Start / Finish gate
  group.add(createStartGate(samples[0], trackWidth));

  // Decorations
  for (const item of data.decorations || []) {
    group.add(createDecoration(item, getTerrainHeight));
  }

  const startSample = samples[0];
  const startYaw = Math.atan2(startSample.tangent.x, startSample.tangent.z);

  return {
    id: data.id || 'custom',
    name: data.name || 'Unnamed Course',
    trackWidth,
    closed,
    environment: {
      skyColor: data.environment?.skyColor || '#87ceeb',
      fogColor: data.environment?.fogColor || data.environment?.skyColor || '#87ceeb'
    },
    group,
    curve,
    samples,
    totalLength,
    getTerrainHeight,
    startPosition: startSample.point.clone(),
    startYaw
  };
}

