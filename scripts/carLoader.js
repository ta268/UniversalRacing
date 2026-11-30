import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const DEFAULT_CAR_CONFIG = {
  body: {
    file: 'models/body.glb',
    scale: 1,
    position: [0, 0, 0],
    rotationY: 0
  },
  wheel: {
    file: 'models/wheel.glb',
    scale: 1,
    rotationY: 0,
    flipRight: true,
    positions: {
      frontLeft: [0.95, 0.36, 1.3],
      frontRight: [-0.95, 0.36, 1.3],
      rearLeft: [0.95, 0.36, -1.3],
      rearRight: [-0.95, 0.36, -1.3]
    }
  },
  cockpitOffset: [0, 1.25, 0.25]
};

/**
 * Creates a procedural fallback car body (+Z forward).
 */
function createFallbackBody(colorHex = '#e63946') {
  const bodyGroup = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    metalness: 0.45,
    roughness: 0.3
  });
  const cabinMat = new THREE.MeshStandardMaterial({
    color: 0x1d2430,
    metalness: 0.7,
    roughness: 0.2
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xf1faee,
    roughness: 0.4
  });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.55, 4.2), bodyMat);
  chassis.position.set(0, 0.55, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.52, 2.0), cabinMat);
  cabin.position.set(0, 1.05, -0.2);
  cabin.castShadow = true;
  bodyGroup.add(cabin);

  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.1, 0.45), accentMat);
  wing.position.set(0, 1.15, -1.85);
  wing.castShadow = true;
  bodyGroup.add(wing);

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff3b0,
    emissive: 0xffe066,
    emissiveIntensity: 0.8
  });
  const lightGeo = new THREE.BoxGeometry(0.35, 0.14, 0.08);
  const hlLeft = new THREE.Mesh(lightGeo, headlightMat);
  hlLeft.position.set(0.6, 0.6, 2.1);
  const hlRight = new THREE.Mesh(lightGeo, headlightMat);
  hlRight.position.set(-0.6, 0.6, 2.1);
  bodyGroup.add(hlLeft, hlRight);

  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xff2a2a,
    emissive: 0xd90429,
    emissiveIntensity: 0.7
  });
  const tlLeft = new THREE.Mesh(lightGeo, taillightMat);
  tlLeft.position.set(0.6, 0.62, -2.1);
  const tlRight = new THREE.Mesh(lightGeo, taillightMat);
  tlRight.position.set(-0.6, 0.62, -2.1);
  bodyGroup.add(tlLeft, tlRight);

  return bodyGroup;
}

/**
 * Creates a procedural fallback wheel mesh.
 */
function createFallbackWheel() {
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.85 });
  const mesh = new THREE.Mesh(wheelGeo, wheelMat);
  mesh.castShadow = true;
  return mesh;
}

function enableShadows(object3d) {
  object3d.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

async function fetchCarConfig(configUrl) {
  if (!configUrl) return null;
  try {
    const res = await fetch(configUrl);
    if (!res.ok) return null;
    const json = await res.json();
    return {
      body: { ...DEFAULT_CAR_CONFIG.body, ...(json.body || {}) },
      wheel: {
        ...DEFAULT_CAR_CONFIG.wheel,
        ...(json.wheel || {}),
        positions: {
          ...DEFAULT_CAR_CONFIG.wheel.positions,
          ...(json.wheel?.positions || {})
        }
      },
      cockpitOffset: json.cockpitOffset || DEFAULT_CAR_CONFIG.cockpitOffset
    };
  } catch {
    return null;
  }
}

/**
 * Loads separate body and wheel .glb models configured by a car config JSON,
 * or creates a color-coded fallback car when modelConfig is null/missing.
 * @param {string | {modelConfig?: string|null, fallbackColor?: string}} options
 */
export async function loadCarModel(options = 'models/car.json') {
  const configUrl = typeof options === 'string' ? options : options?.modelConfig ?? null;
  const fallbackColor = typeof options === 'object' && options?.fallbackColor ? options.fallbackColor : '#e63946';

  const config = (await fetchCarConfig(configUrl)) || {
    ...DEFAULT_CAR_CONFIG,
    body: { ...DEFAULT_CAR_CONFIG.body, file: null },
    wheel: { ...DEFAULT_CAR_CONFIG.wheel, file: null }
  };

  const loader = new GLTFLoader();
  const root = new THREE.Group();
  const chassisTiltGroup = new THREE.Group();
  root.add(chassisTiltGroup);

  // 1. Load Body
  let bodyLoaded = false;
  if (config.body.file) {
    try {
      const bodyGltf = await loader.loadAsync(config.body.file);
      const bodyObj = bodyGltf.scene;
      enableShadows(bodyObj);

      const s = config.body.scale ?? 1;
      bodyObj.scale.setScalar(s);
      const [bx, by, bz] = config.body.position || [0, 0, 0];
      bodyObj.position.set(bx, by, bz);
      bodyObj.rotation.y = config.body.rotationY || 0;

      chassisTiltGroup.add(bodyObj);
      bodyLoaded = true;
    } catch {
      console.info(`[carLoader] ${config.body.file} が見つからないため、仮ボディを使用します。`);
    }
  }
  if (!bodyLoaded) {
    chassisTiltGroup.add(createFallbackBody(fallbackColor));
  }

  // 2. Load Wheel template (shared across 4 corners)
  let wheelLoaded = false;
  let wheelTemplate = null;
  if (config.wheel.file) {
    try {
      const wheelGltf = await loader.loadAsync(config.wheel.file);
      wheelTemplate = wheelGltf.scene;
      enableShadows(wheelTemplate);
      wheelLoaded = true;
    } catch {
      console.info(`[carLoader] ${config.wheel.file} が見つからないため、仮ホイールを使用します。`);
    }
  }

  const frontPivots = [];
  const wheelMeshes = [];
  const wheelOrder = [
    { key: 'frontLeft', isFront: true, isRight: false },
    { key: 'frontRight', isFront: true, isRight: true },
    { key: 'rearLeft', isFront: false, isRight: false },
    { key: 'rearRight', isFront: false, isRight: true }
  ];

  for (const slot of wheelOrder) {
    const pos = config.wheel.positions[slot.key] || [0, 0.36, 0];
    const steerPivot = new THREE.Group();
    steerPivot.position.set(pos[0], pos[1], pos[2]);

    const spinGroup = new THREE.Group();

    if (wheelTemplate) {
      const clone = wheelTemplate.clone(true);
      const ws = config.wheel.scale ?? 1;
      clone.scale.setScalar(ws);

      // Center wheel around its bounding box so it spins cleanly on its axle
      const box = new THREE.Box3().setFromObject(clone);
      const center = box.getCenter(new THREE.Vector3());
      clone.position.sub(center);

      const orientGroup = new THREE.Group();
      orientGroup.add(clone);
      orientGroup.rotation.y =
        (config.wheel.rotationY || 0) +
        (slot.isRight && config.wheel.flipRight ? Math.PI : 0);

      spinGroup.add(orientGroup);
    } else {
      spinGroup.add(createFallbackWheel());
    }

    steerPivot.add(spinGroup);
    root.add(steerPivot);

    if (slot.isFront) {
      frontPivots.push(steerPivot);
    }
    wheelMeshes.push(spinGroup);
  }

  const [cx, cy, cz] = config.cockpitOffset || [0, 1.25, 0.25];

  return {
    mesh: root,
    chassisTiltGroup,
    frontPivots,
    wheelMeshes,
    cockpitOffset: new THREE.Vector3(cx, cy, cz),
    bodyLoaded,
    wheelLoaded,
    isFallback: !bodyLoaded && !wheelLoaded
  };
}
