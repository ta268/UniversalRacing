import * as THREE from 'three';
import { fetchMapIndex, loadMapFromJson } from './mapLoader.js';
import { loadCarModel } from './carLoader.js';
import { CarPhysics } from './physics.js';

const container = document.getElementById('game-container');
const mapSelect = document.getElementById('map-select');
const cameraBtn = document.getElementById('camera-btn');
const resetBtn = document.getElementById('reset-btn');
const carStatusEl = document.getElementById('car-status');
const lapCountEl = document.getElementById('lap-count');
const lapTimeEl = document.getElementById('lap-time');
const bestTimeEl = document.getElementById('best-time');
const speedValueEl = document.getElementById('speed-value');
const driftBadgeEl = document.getElementById('drift-badge');

// Scene & Renderer
const scene = new THREE.Scene();
scene.background = new THREE.Color('#87ceeb');
scene.fog = new THREE.Fog('#87ceeb', 140, 450);

const camera = new THREE.PerspectiveCamera(
  65,
  window.innerWidth / window.innerHeight,
  0.1,
  900
);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

// Lighting
const hemiLight = new THREE.HemisphereLight(0xdff2ff, 0x3b4d3b, 0.85);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff5e4, 1.4);
sunLight.position.set(80, 120, 60);
sunLight.castShadow = true;
sunLight.shadow.mapSize.width = 2048;
sunLight.shadow.mapSize.height = 2048;
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 400;
const shadowExtent = 160;
sunLight.shadow.camera.left = -shadowExtent;
sunLight.shadow.camera.right = shadowExtent;
sunLight.shadow.camera.top = shadowExtent;
sunLight.shadow.camera.bottom = -shadowExtent;
scene.add(sunLight);
scene.add(sunLight.target);

// Skid marks pool
const MAX_SKIDS = 240;
const skidMeshes = [];
const skidGeo = new THREE.PlaneGeometry(0.32, 0.9);
skidGeo.rotateX(-Math.PI / 2);
const skidMat = new THREE.MeshBasicMaterial({
  color: 0x111111,
  transparent: true,
  opacity: 0.45,
  depthWrite: false
});
let skidCursor = 0;
let skidTimer = 0;

function spawnSkidPair(pos, yaw) {
  const rx = -Math.cos(yaw);
  const rz = Math.sin(yaw);
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);

  const offsets = [0.85, -0.85];
  for (const side of offsets) {
    let mesh = skidMeshes[skidCursor];
    if (!mesh) {
      mesh = new THREE.Mesh(skidGeo, skidMat);
      scene.add(mesh);
      skidMeshes[skidCursor] = mesh;
    }
    mesh.position.set(
      pos.x + rx * side - fx * 1.25,
      pos.y + 0.04,
      pos.z + rz * side - fz * 1.25
    );
    mesh.rotation.y = yaw;
    mesh.visible = true;
    skidCursor = (skidCursor + 1) % MAX_SKIDS;
  }
}

function clearSkids() {
  for (const m of skidMeshes) {
    if (m) m.visible = false;
  }
}

// Game state
let currentTrack = null;
let carModel = null;
const physics = new CarPhysics();
let cameraMode = 'TPS'; // 'TPS' | 'FPS'
const tpsCamPos = new THREE.Vector3();
const tpsLookTarget = new THREE.Vector3();

// Input state
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') e.preventDefault();
  keys.add(e.code);

  if (e.code === 'KeyC' && !e.repeat) {
    toggleCameraMode();
  } else if (e.code === 'KeyR' && !e.repeat) {
    resetCar();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

function getInput() {
  let throttle = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) throttle += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) throttle -= 1;

  let steer = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) steer += 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) steer -= 1;

  const drift = keys.has('Space') || keys.has('ShiftLeft') || keys.has('ShiftRight');
  return { throttle, steer, drift };
}

let camYawOffset = 0;
let camPitchOffset = 0;
let isRightDragging = false;
let lastPointerX = 0;
let lastPointerY = 0;

renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button === 2) {
    isRightDragging = true;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  }
});

window.addEventListener('pointermove', (e) => {
  if (!isRightDragging) return;
  const dx = e.clientX - lastPointerX;
  const dy = e.clientY - lastPointerY;
  lastPointerX = e.clientX;
  lastPointerY = e.clientY;

  camYawOffset -= dx * 0.006;
  camPitchOffset = Math.max(-0.22, Math.min(0.85, camPitchOffset + dy * 0.005));
});

const stopRightDrag = () => {
  isRightDragging = false;
};
window.addEventListener('pointerup', stopRightDrag);
window.addEventListener('pointercancel', stopRightDrag);
window.addEventListener('blur', stopRightDrag);

function toggleCameraMode() {
  cameraMode = cameraMode === 'TPS' ? 'FPS' : 'TPS';
  camYawOffset = 0;
  camPitchOffset = 0;
  cameraBtn.textContent = `CAM: ${cameraMode} (C)`;
}

function resetCar() {
  if (!currentTrack) return;
  camYawOffset = 0;
  camPitchOffset = 0;
  physics.reset(currentTrack);
  snapCameraToCar();
}

function snapCameraToCar() {
  const fx = Math.sin(physics.yaw);
  const fz = Math.cos(physics.yaw);
  tpsCamPos.set(
    physics.position.x - fx * 8,
    physics.position.y + 3.4,
    physics.position.z - fz * 8
  );
  tpsLookTarget.set(
    physics.position.x + fx * 5,
    physics.position.y + 1.2,
    physics.position.z + fz * 5
  );
}

cameraBtn.addEventListener('click', toggleCameraMode);
resetBtn.addEventListener('click', resetCar);

function formatTime(seconds) {
  if (seconds === null || !Number.isFinite(seconds)) return '--:--.--';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const cs = Math.floor((seconds * 100) % 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

async function switchMap(mapFile) {
  if (currentTrack) {
    scene.remove(currentTrack.group);
  }
  clearSkids();

  currentTrack = await loadMapFromJson(mapFile);
  scene.add(currentTrack.group);

  scene.background = new THREE.Color(currentTrack.environment.skyColor);
  scene.fog = new THREE.Fog(currentTrack.environment.fogColor, 140, 450);

  physics.bestLapTime = null;
  resetCar();
}

mapSelect.addEventListener('change', (e) => {
  switchMap(e.target.value);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Initialization
async function init() {
  const [maps, loadedCar] = await Promise.all([
    fetchMapIndex(),
    loadCarModel('models/car.json')
  ]);

  carModel = loadedCar;
  scene.add(carModel.mesh);

  const bodyLabel = carModel.bodyLoaded ? 'GLB' : '仮';
  const wheelLabel = carModel.wheelLoaded ? 'GLB' : '仮';
  carStatusEl.textContent = `車両: ボディ(${bodyLabel}) / ホイール(${wheelLabel})`;

  for (const m of maps) {
    const opt = document.createElement('option');
    opt.value = m.file;
    opt.textContent = m.name;
    mapSelect.appendChild(opt);
  }

  if (maps.length > 0) {
    await switchMap(maps[0].file);
  }

  requestAnimationFrame(animate);
}

let lastTime = performance.now();

function animate(now) {
  requestAnimationFrame(animate);
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  if (currentTrack && carModel) {
    const input = getInput();
    physics.update(dt, input, currentTrack);

    // Update car mesh transform
    carModel.mesh.position.copy(physics.position);
    carModel.mesh.rotation.y = physics.yaw;

    // Animate fallback car wheels
    for (const pivot of carModel.frontPivots) {
      pivot.rotation.y = physics.steerAngle;
    }
    for (const wheel of carModel.wheelMeshes) {
      wheel.rotation.x = physics.wheelSpin;
    }

    // Skid marks while drifting on road
    if (physics.isDrifting && !physics.offTrack) {
      skidTimer += dt;
      if (skidTimer >= 0.025) {
        skidTimer = 0;
        spawnSkidPair(physics.position, physics.yaw);
      }
    }

    // Keep directional shadow centered near car
    sunLight.position.set(
      physics.position.x + 80,
      physics.position.y + 120,
      physics.position.z + 60
    );
    sunLight.target.position.copy(physics.position);
    sunLight.target.updateMatrixWorld();

    // Update Camera (TPS / FPS)
    const viewYaw = physics.yaw + camYawOffset;
    const vx = Math.sin(viewYaw);
    const vz = Math.cos(viewYaw);

    if (cameraMode === 'TPS') {
      const pitch = Math.max(0.06, Math.min(1.15, 0.28 + camPitchOffset));
      const dist = 8.4;
      const horizDist = Math.cos(pitch) * dist;
      const desiredPos = new THREE.Vector3(
        physics.position.x - vx * horizDist,
        physics.position.y + 1.1 + Math.sin(pitch) * dist,
        physics.position.z - vz * horizDist
      );
      const lookAheadDist = Math.abs(camYawOffset) < 0.05 ? 6.0 : 0.0;
      const desiredLook = new THREE.Vector3(
        physics.position.x + vx * lookAheadDist,
        physics.position.y + 1.15,
        physics.position.z + vz * lookAheadDist
      );

      const lerpAlpha = isRightDragging ? 1 : Math.min(1, dt * 8.5);
      tpsCamPos.lerp(desiredPos, lerpAlpha);
      tpsLookTarget.lerp(desiredLook, isRightDragging ? 1 : Math.min(1, dt * 12));

      camera.position.copy(tpsCamPos);
      camera.lookAt(tpsLookTarget);
      carModel.mesh.visible = true;
    } else {
      // FPS cockpit view
      const offset = carModel.cockpitOffset.clone();
      offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), physics.yaw);
      camera.position.copy(physics.position).add(offset);

      const lookPitch = Math.max(-0.6, Math.min(0.6, -camPitchOffset));
      const cosP = Math.cos(lookPitch);
      const lookAhead = new THREE.Vector3(
        camera.position.x + vx * cosP * 25,
        camera.position.y + Math.sin(lookPitch) * 25,
        camera.position.z + vz * cosP * 25
      );
      camera.lookAt(lookAhead);
      carModel.mesh.visible = true;
    }

    // Dynamic FOV with speed / boost
    const targetFov = 65 + Math.min(18, physics.speed * 0.32) + (physics.boostTimer > 0 ? 6 : 0);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6);
      camera.updateProjectionMatrix();
    }

    // Update HUD
    const kmh = Math.round(physics.speed * 3.6);
    speedValueEl.textContent = String(kmh);
    lapCountEl.textContent = String(physics.lap);
    lapTimeEl.textContent = formatTime(physics.lapTime);
    bestTimeEl.textContent = formatTime(physics.bestLapTime);

    if (physics.boostTimer > 0) {
      driftBadgeEl.textContent = 'BOOST!';
      driftBadgeEl.className = 'drift-badge active boost';
    } else if (physics.isDrifting) {
      driftBadgeEl.textContent = physics.driftCharge >= 0.75 ? 'DRIFT MAX' : 'DRIFT';
      driftBadgeEl.className = 'drift-badge active';
    } else {
      driftBadgeEl.className = 'drift-badge';
    }
  }

  renderer.render(scene, camera);
}

init().catch((err) => {
  console.error(err);
  carStatusEl.textContent = `初期化エラー: ${err.message}`;
});

