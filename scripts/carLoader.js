import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Builds a procedural fallback racing car when models/car.glb is not yet provided.
 * Forward direction is +Z.
 */
function createFallbackCar() {
  const root = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xe63946,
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

  // Lower chassis
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.55, 4.2), bodyMat);
  chassis.position.set(0, 0.55, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  root.add(chassis);

  // Cabin
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.52, 2.0), cabinMat);
  cabin.position.set(0, 1.05, -0.2);
  cabin.castShadow = true;
  root.add(cabin);

  // Rear wing
  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.1, 0.45), accentMat);
  wing.position.set(0, 1.15, -1.85);
  wing.castShadow = true;
  root.add(wing);

  // Headlights (+Z front)
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff3b0,
    emissive: 0xffe066,
    emissiveIntensity: 0.8
  });
  const hlGeo = new THREE.BoxGeometry(0.35, 0.14, 0.08);
  const hlLeft = new THREE.Mesh(hlGeo, headlightMat);
  hlLeft.position.set(0.6, 0.6, 2.1);
  const hlRight = new THREE.Mesh(hlGeo, headlightMat);
  hlRight.position.set(-0.6, 0.6, 2.1);
  root.add(hlLeft, hlRight);

  // Taillights (-Z rear)
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xff2a2a,
    emissive: 0xd90429,
    emissiveIntensity: 0.7
  });
  const tlLeft = new THREE.Mesh(hlGeo, taillightMat);
  tlLeft.position.set(0.6, 0.62, -2.1);
  const tlRight = new THREE.Mesh(hlGeo, taillightMat);
  tlRight.position.set(-0.6, 0.62, -2.1);
  root.add(tlLeft, tlRight);

  // Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.85 });

  const makeWheel = (x, z) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.36, z);
    const mesh = new THREE.Mesh(wheelGeo, wheelMat);
    mesh.castShadow = true;
    pivot.add(mesh);
    root.add(pivot);
    return { pivot, mesh };
  };

  const fl = makeWheel(0.95, 1.3);
  const fr = makeWheel(-0.95, 1.3);
  const rl = makeWheel(0.95, -1.3);
  const rr = makeWheel(-0.95, -1.3);

  return {
    mesh: root,
    frontPivots: [fl.pivot, fr.pivot],
    wheelMeshes: [fl.mesh, fr.mesh, rl.mesh, rr.mesh],
    cockpitOffset: new THREE.Vector3(0, 1.25, 0.25),
    isFallback: true
  };
}

/**
 * Loads a .glb car model via GLTFLoader, falling back to a procedural car if unavailable.
 * @param {string} url
 */
export async function loadCarModel(url = 'models/car.glb') {
  const loader = new GLTFLoader();

  try {
    const gltf = await loader.loadAsync(url);
    const root = new THREE.Group();
    const model = gltf.scene;

    // Normalize shadow casting
    model.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    root.add(model);

    return {
      mesh: root,
      frontPivots: [],
      wheelMeshes: [],
      cockpitOffset: new THREE.Vector3(0, 1.25, 0.25),
      isFallback: false
    };
  } catch (err) {
    console.info(`[carLoader] ${url} が見つからないため、仮の車両モデルを使用します。`);
    return createFallbackCar();
  }
}

