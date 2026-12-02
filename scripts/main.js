import * as THREE from 'three';
import { fetchMapIndex, loadMapFromJson } from './mapLoader.js';
import { loadCarModel } from './carLoader.js';
import { CarPhysics } from './physics.js';
import { GarageManager } from './garage.js';
import { EngineAudio } from './audio.js';
import { MultiplayerClient } from './multiplayer.js';

const container = document.getElementById('game-container');
const hudEl = document.getElementById('hud');
const mapSelect = document.getElementById('map-select');
const garageBtn = document.getElementById('garage-btn');
const cameraBtn = document.getElementById('camera-btn');
const soundBtn = document.getElementById('sound-btn');
const resetBtn = document.getElementById('reset-btn');
const titleScreenEl = document.getElementById('title-screen');
const courseSelectScreenEl = document.getElementById('course-select-screen');
const courseCardGridEl = document.getElementById('course-card-grid');
const titleToCourseBtn = document.getElementById('title-to-course-btn');
const titleToOnlineBtn = document.getElementById('title-to-online-btn');
const titleToGarageBtn = document.getElementById('title-to-garage-btn');
const courseBackTitleBtn = document.getElementById('course-back-title-btn');
const onlineScreenEl = document.getElementById('online-screen');
const onlineBackTitleBtn = document.getElementById('online-back-title-btn');
const playerNameInput = document.getElementById('player-name-input');
const wsUrlInput = document.getElementById('ws-url-input');
const wsReconnectBtn = document.getElementById('ws-reconnect-btn');
const onlineStatusBarEl = document.getElementById('online-status-bar');
const onlineRoomListEl = document.getElementById('online-room-list');
const onlineHudBadgeEl = document.getElementById('online-hud-badge');
const pauseModalEl = document.getElementById('pause-modal');
const pauseResumeBtn = document.getElementById('pause-resume-btn');
const pauseGarageBtn = document.getElementById('pause-garage-btn');
const pauseCourseBtn = document.getElementById('pause-course-btn');
const pauseTitleBtn = document.getElementById('pause-title-btn');
const carStatusEl = document.getElementById('car-status');
const lapCountEl = document.getElementById('lap-count');
const lapTimeEl = document.getElementById('lap-time');
const bestTimeEl = document.getElementById('best-time');
const speedValueEl = document.getElementById('speed-value');
const gearValueEl = document.getElementById('gear-value');
const rpmValueEl = document.getElementById('rpm-value');
const powerValueEl = document.getElementById('power-value');
const torqueValueEl = document.getElementById('torque-value');
const downforceValueEl = document.getElementById('downforce-value');
const drivetrainBadgeEl = document.getElementById('drivetrain-badge');
const shiftModeBadgeEl = document.getElementById('shift-mode-badge');
const slipBadgeEl = document.getElementById('slip-badge');
const garageModalEl = document.getElementById('garage-modal');

// Gran Turismo Tachometer SVG elements
const gtArcBgEl = document.getElementById('gt-arc-bg');
const gtArcRedlineEl = document.getElementById('gt-arc-redline');
const gtArcActiveEl = document.getElementById('gt-arc-active');
const gtTicksEl = document.getElementById('gt-tacho-ticks');
const gtNeedleGroupEl = document.getElementById('gt-needle-group');
const gtShiftLightsEl = document.getElementById('gt-shift-lights');
const gtShiftLightSpans = Array.from(gtShiftLightsEl.querySelectorAll('span'));
const gtBrakeBarEl = document.getElementById('gt-brake-bar');
const gtThrottleBarEl = document.getElementById('gt-throttle-bar');

const GT_CX = 120;
const GT_CY = 122;
const GT_RADIUS = 92;
const GT_START_DEG = -125;
const GT_END_DEG = 125;
let gtMaxDialRpm = 9000;

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad)
  };
}

function describeArc(cx, cy, r, startDeg, endDeg) {
  if (endDeg <= startDeg + 0.1) return '';
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function buildGtTachometerDial(redlineRpm) {
  gtMaxDialRpm = Math.ceil((redlineRpm + 1000) / 1000) * 1000;
  const totalSpan = GT_END_DEG - GT_START_DEG;

  gtArcBgEl.setAttribute('d', describeArc(GT_CX, GT_CY, GT_RADIUS, GT_START_DEG, GT_END_DEG));

  const redStartFrac = Math.min(0.98, (redlineRpm * 0.92) / gtMaxDialRpm);
  const redStartDeg = GT_START_DEG + totalSpan * redStartFrac;
  gtArcRedlineEl.setAttribute('d', describeArc(GT_CX, GT_CY, GT_RADIUS, redStartDeg, GT_END_DEG));

  // Build major (1000 rpm) & minor (500 rpm) ticks + numbers
  const svgNS = 'http://www.w3.org/2000/svg';
  gtTicksEl.innerHTML = '';
  const steps = gtMaxDialRpm / 500;
  for (let i = 0; i <= steps; i++) {
    const rpmVal = i * 500;
    const isMajor = i % 2 === 0;
    const frac = rpmVal / gtMaxDialRpm;
    const deg = GT_START_DEG + totalSpan * frac;
    const isRed = rpmVal >= redlineRpm * 0.92;

    const pOut = polarToCartesian(GT_CX, GT_CY, GT_RADIUS + 5, deg);
    const pIn = polarToCartesian(GT_CX, GT_CY, GT_RADIUS - (isMajor ? 9 : 4), deg);

    const line = document.createElementNS(svgNS, 'line');
    line.setAttribute('x1', pIn.x.toFixed(1));
    line.setAttribute('y1', pIn.y.toFixed(1));
    line.setAttribute('x2', pOut.x.toFixed(1));
    line.setAttribute('y2', pOut.y.toFixed(1));
    line.setAttribute('class', `${isMajor ? 'gt-tick-major' : 'gt-tick-minor'}${isRed ? ' gt-tick-red' : ''}`);
    gtTicksEl.appendChild(line);

    if (isMajor) {
      const pNum = polarToCartesian(GT_CX, GT_CY, GT_RADIUS - 20, deg);
      const text = document.createElementNS(svgNS, 'text');
      text.setAttribute('x', pNum.x.toFixed(1));
      text.setAttribute('y', pNum.y.toFixed(1));
      text.setAttribute('class', `gt-tick-num${isRed ? ' red' : ''}`);
      text.textContent = String(rpmVal / 1000);
      gtTicksEl.appendChild(text);
    }
  }
}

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
let gameState = 'TITLE'; // 'TITLE' | 'COURSE_SELECT' | 'ONLINE_LOBBY' | 'PLAYING' | 'PAUSED'
let currentTrack = null;
let carModel = null;
const physics = new CarPhysics();
const engineAudio = new EngineAudio();
let cameraMode = 'TPS'; // 'TPS' | 'FPS'
const tpsCamPos = new THREE.Vector3();
const tpsLookTarget = new THREE.Vector3();

const multiplayer = new MultiplayerClient({
  scene,
  onStatusChange: (text, mode) => {
    onlineStatusBarEl.textContent = text;
    onlineStatusBarEl.className = `online-status-bar ${mode || ''}`;
  },
  onRoomsUpdate: (rooms) => {
    renderOnlineRooms(rooms);
  },
  onPlayerCountChange: (count) => {
    if (multiplayer.isInRoom()) {
      const modeTag = multiplayer.mode === 'ws' ? 'WS' : 'LOCAL';
      onlineHudBadgeEl.textContent = `ONLINE [${modeTag}] ${multiplayer.activeRoom.name} · ${count}人参加中`;
      onlineHudBadgeEl.classList.remove('hidden');
    } else {
      onlineHudBadgeEl.classList.add('hidden');
    }
  }
});

function renderOnlineRooms(rooms) {
  onlineRoomListEl.innerHTML = '';
  for (const room of rooms) {
    const row = document.createElement('div');
    row.className = 'room-row';
    row.innerHTML = `
      <div>
        <div class="room-info-title">${room.name}</div>
        <div class="room-info-meta">コース: ${room.mapName || room.mapFile} · 参加人数: ${room.playerCount ?? 0} / ${room.maxPlayers}</div>
      </div>
      <button class="primary-btn" type="button">入室して走る</button>
    `;
    row.querySelector('button').addEventListener('click', async () => {
      mapSelect.value = room.mapFile;
      await switchMap(room.mapFile);
      const activeCar = garage.getActiveCar();
      await multiplayer.joinRoom(room, {
        name: playerNameInput.value.trim() || 'Driver',
        carId: activeCar.id,
        fallbackColor: activeCar.fallbackColor
      });
      engineAudio.unlock();
      setGameState('PLAYING');
    });
    onlineRoomListEl.appendChild(row);
  }
}

function setGameState(nextState) {
  const leavingPlaying =
    (gameState === 'PLAYING' || gameState === 'PAUSED') &&
    (nextState === 'TITLE' || nextState === 'COURSE_SELECT' || nextState === 'ONLINE_LOBBY');
  if (leavingPlaying && multiplayer.isInRoom()) {
    multiplayer.leaveRoom();
  }

  gameState = nextState;
  keys.clear();

  titleScreenEl.classList.toggle('active', gameState === 'TITLE');
  courseSelectScreenEl.classList.toggle('active', gameState === 'COURSE_SELECT');
  onlineScreenEl.classList.toggle('active', gameState === 'ONLINE_LOBBY');
  pauseModalEl.classList.toggle('open', gameState === 'PAUSED');
  hudEl.classList.toggle(
    'hidden',
    gameState === 'TITLE' || gameState === 'COURSE_SELECT' || gameState === 'ONLINE_LOBBY'
  );

  if (gameState === 'PLAYING') {
    snapCameraToCar();
  }
}

titleToCourseBtn.addEventListener('click', () => {
  setGameState('COURSE_SELECT');
});
titleToOnlineBtn.addEventListener('click', async () => {
  setGameState('ONLINE_LOBBY');
  renderOnlineRooms(multiplayer.rooms);
  await multiplayer.connect(wsUrlInput.value.trim() || 'ws://localhost:8080');
});
titleToGarageBtn.addEventListener('click', () => {
  garage.open();
});
courseBackTitleBtn.addEventListener('click', () => {
  setGameState('TITLE');
});
onlineBackTitleBtn.addEventListener('click', () => {
  setGameState('TITLE');
});
wsReconnectBtn.addEventListener('click', async () => {
  await multiplayer.connect(wsUrlInput.value.trim() || 'ws://localhost:8080');
});
pauseModalEl.querySelector('.pause-backdrop').addEventListener('click', () => {
  if (gameState === 'PAUSED') setGameState('PLAYING');
});
pauseResumeBtn.addEventListener('click', () => {
  setGameState('PLAYING');
});
pauseGarageBtn.addEventListener('click', () => {
  pauseModalEl.classList.remove('open');
  gameState = 'PLAYING';
  garage.open();
});
pauseCourseBtn.addEventListener('click', () => {
  setGameState('COURSE_SELECT');
});
pauseTitleBtn.addEventListener('click', () => {
  setGameState('TITLE');
});

// Garage Manager
const garage = new GarageManager({
  modalEl: garageModalEl,
  onSelectCar: async (carDef) => {
    await equipCar(carDef);
  },
  onSpecsChange: (specs) => {
    physics.applySpecs(specs);
    updateCarStatusBadge();
  },
  onToggleOpen: (isOpen) => {
    if (isOpen) keys.clear();
  }
});

async function equipCar(carDef) {
  if (carModel) {
    scene.remove(carModel.mesh);
  }
  carModel = await loadCarModel({
    modelConfig: carDef.modelConfig,
    fallbackColor: carDef.fallbackColor
  });
  scene.add(carModel.mesh);
  physics.applySpecs(carDef.specs);
  updateCarStatusBadge();
}

function updateCarStatusBadge() {
  if (!carModel) return;
  const activeCar = garage.getActiveCar();
  const s = physics.specs;
  const modelTag = carModel.bodyLoaded ? 'GLB' : '仮モデル';
  carStatusEl.textContent = `${activeCar.name} [${s.drivetrain} / ${s.engineLayout}] (${modelTag})`;
  drivetrainBadgeEl.textContent = s.drivetrain;
  shiftModeBadgeEl.textContent = s.shiftMode;
  buildGtTachometerDial(s.redlineRpm);
  engineAudio.setCarCharacter(s);
}

function toggleSound() {
  engineAudio.unlock();
  const muted = engineAudio.toggleMute();
  soundBtn.textContent = `SOUND: ${muted ? 'OFF' : 'ON'} (M)`;
}

// Input state
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (gameState === 'PLAYING') {
    engineAudio.unlock();
  }

  if (e.code === 'Escape' && !e.repeat) {
    if (garage.isOpen()) {
      garage.close();
      return;
    }
    if (gameState === 'PAUSED') {
      setGameState('PLAYING');
      return;
    }
    if (gameState === 'COURSE_SELECT' || gameState === 'ONLINE_LOBBY') {
      setGameState('TITLE');
      return;
    }
  }

  if (e.code === 'KeyP' && !e.repeat && !garage.isOpen()) {
    if (gameState === 'PLAYING') {
      setGameState('PAUSED');
      return;
    }
    if (gameState === 'PAUSED') {
      setGameState('PLAYING');
      return;
    }
  }

  if (e.code === 'KeyM' && !e.repeat && gameState === 'PLAYING') {
    toggleSound();
    return;
  }
  if (e.code === 'KeyG' && !e.repeat && (gameState === 'PLAYING' || gameState === 'TITLE')) {
    garage.toggle();
    return;
  }
  if (garage.isOpen() || gameState !== 'PLAYING') return;

  if (e.code === 'Space') e.preventDefault();
  keys.add(e.code);

  if (e.code === 'KeyC' && !e.repeat) {
    toggleCameraMode();
  } else if (e.code === 'KeyR' && !e.repeat) {
    resetCar();
  } else if (e.code === 'KeyE' && !e.repeat) {
    physics.shiftUp();
  } else if (e.code === 'KeyQ' && !e.repeat) {
    physics.shiftDown();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

function getInput() {
  if (garage.isOpen()) {
    return { throttle: 0, steer: 0, handbrake: false };
  }
  let throttle = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) throttle += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) throttle -= 1;

  let steer = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) steer += 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) steer -= 1;

  const handbrake = keys.has('Space');
  return { throttle, steer, handbrake };
}

// Right-click drag camera orbit
let camYawOffset = 0;
let camPitchOffset = 0;
let isRightDragging = false;
let lastPointerX = 0;
let lastPointerY = 0;

renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

renderer.domElement.addEventListener('pointerdown', (e) => {
  engineAudio.unlock();
  if (e.button === 2 && !garage.isOpen()) {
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

garageBtn.addEventListener('click', () => {
  engineAudio.unlock();
  garage.toggle();
});
cameraBtn.addEventListener('click', toggleCameraMode);
soundBtn.addEventListener('click', toggleSound);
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
  const [maps] = await Promise.all([
    fetchMapIndex(),
    garage.init()
  ]);

  await equipCar(garage.getActiveCar());

  for (let i = 0; i < maps.length; i++) {
    const m = maps[i];
    const opt = document.createElement('option');
    opt.value = m.file;
    opt.textContent = m.name;
    mapSelect.appendChild(opt);

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'course-card';
    card.innerHTML = `
      <span class="course-card-idx">COURSE ${String(i + 1).padStart(2, '0')}</span>
      <span class="course-card-name">${m.name}</span>
      <span class="course-card-file">${m.file}</span>
      <span class="course-card-cta">このコースで走る →</span>
    `;
    card.addEventListener('click', async () => {
      mapSelect.value = m.file;
      await switchMap(m.file);
      engineAudio.unlock();
      setGameState('PLAYING');
    });
    courseCardGridEl.appendChild(card);
  }

  if (maps.length > 0) {
    await switchMap(maps[0].file);
  }

  setGameState('TITLE');
  requestAnimationFrame(animate);
}

let lastTime = performance.now();

function animate(now) {
  requestAnimationFrame(animate);
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  if (currentTrack && carModel) {
    const isDriving = gameState === 'PLAYING' && !garage.isOpen();
    if (isDriving) {
      const input = getInput();
      physics.update(dt, input, currentTrack);
    }

    if (multiplayer.isInRoom()) {
      const activeCar = garage.getActiveCar();
      multiplayer.update(dt, now, physics, activeCar.fallbackColor);
    }

    // Update engine audio pitch & tone from RPM / throttle
    engineAudio.update({
      rpm: physics.rpm,
      redlineRpm: physics.specs.redlineRpm,
      throttle: isDriving ? physics.throttleInput : 0,
      paused: !isDriving
    });

    // Update car mesh transform & visual body pitch/roll
    carModel.mesh.position.copy(physics.position);
    carModel.mesh.rotation.y = physics.yaw;
    if (carModel.chassisTiltGroup) {
      carModel.chassisTiltGroup.rotation.x = physics.bodyPitch;
      carModel.chassisTiltGroup.rotation.z = physics.bodyRoll;
    }

    // Animate wheels
    for (const pivot of carModel.frontPivots) {
      pivot.rotation.y = physics.steerAngle;
    }
    for (const wheel of carModel.wheelMeshes) {
      wheel.rotation.x = physics.wheelSpin;
    }

    // Skid marks when tires exceed grip on road
    if (isDriving && physics.isSliding && !physics.offTrack) {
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

    // Update Camera (Showcase orbit on Title/Course Select, or TPS/FPS while driving)
    const viewYaw = physics.yaw + camYawOffset;
    const vx = Math.sin(viewYaw);
    const vz = Math.cos(viewYaw);

    if (gameState === 'TITLE' || gameState === 'COURSE_SELECT' || gameState === 'ONLINE_LOBBY') {
      const orbitAngle = now * 0.00028;
      const orbitDist = 7.4;
      camera.position.set(
        physics.position.x + Math.sin(orbitAngle) * orbitDist,
        physics.position.y + 2.35,
        physics.position.z + Math.cos(orbitAngle) * orbitDist
      );
      camera.lookAt(physics.position.x, physics.position.y + 0.9, physics.position.z);
      carModel.mesh.visible = true;
    } else if (cameraMode === 'TPS') {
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

    // Dynamic FOV with speed
    const targetFov = 65 + Math.min(20, physics.speed * 0.28);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6);
      camera.updateProjectionMatrix();
    }

    // Update Gran Turismo Telemetry HUD
    const kmh = Math.round(physics.speed * 3.6);
    speedValueEl.textContent = String(kmh);
    gearValueEl.textContent =
      physics.gear === -1 ? 'R' : physics.gear === 0 ? 'N' : String(physics.gear);

    const rpmRounded = Math.round(physics.rpm);
    rpmValueEl.textContent = String(rpmRounded);

    const redline = physics.specs.redlineRpm;
    const dialFrac = Math.max(0, Math.min(1, physics.rpm / gtMaxDialRpm));
    const currentDeg = GT_START_DEG + (GT_END_DEG - GT_START_DEG) * dialFrac;
    gtNeedleGroupEl.setAttribute('transform', `translate(${GT_CX}, ${GT_CY}) rotate(${currentDeg.toFixed(1)})`);
    gtArcActiveEl.setAttribute('d', describeArc(GT_CX, GT_CY, GT_RADIUS, GT_START_DEG, currentDeg));

    const rpmRatio = physics.rpm / redline;
    const isNearRedline = rpmRatio >= 0.91;
    gearValueEl.className = isNearRedline ? 'gt-gear redline' : 'gt-gear';

    // 10-LED Shift Light bar (lights from 65% to 95% RPM, flashes above 93%)
    const flashOn = rpmRatio >= 0.93 && Math.floor(now / 70) % 2 === 0;
    gtShiftLightsEl.className = flashOn ? 'gt-shift-lights flash' : 'gt-shift-lights';
    const litCount = Math.round(Math.max(0, Math.min(1, (rpmRatio - 0.6) / 0.35)) * gtShiftLightSpans.length);
    for (let i = 0; i < gtShiftLightSpans.length; i++) {
      if (flashOn) {
        gtShiftLightSpans[i].className = '';
      } else if (i < litCount) {
        gtShiftLightSpans[i].className = i >= 7 ? 'lit-red' : i >= 4 ? 'lit-amber' : 'lit-cyan';
      } else {
        gtShiftLightSpans[i].className = '';
      }
    }

    // Vertical Brake & Throttle bars
    gtBrakeBarEl.style.height = `${Math.round(physics.brakeInput * 100)}%`;
    gtThrottleBarEl.style.height = `${Math.round(physics.throttleInput * 100)}%`;

    powerValueEl.textContent = `${Math.round(physics.currentPowerPs)} PS`;
    torqueValueEl.textContent = `${Math.round(physics.currentTorque)} N·m`;
    downforceValueEl.textContent = `${Math.round(physics.downforceN / 9.81)} kgf`;

    lapCountEl.textContent = String(physics.lap);
    lapTimeEl.textContent = formatTime(physics.lapTime);
    bestTimeEl.textContent = formatTime(physics.bestLapTime);

    slipBadgeEl.className = physics.isSliding ? 'gt-slip-lamp active' : 'gt-slip-lamp';
  }

  renderer.render(scene, camera);
}

init().catch((err) => {
  console.error(err);
  carStatusEl.textContent = `初期化エラー: ${err.message}`;
});
