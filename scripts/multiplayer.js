import * as THREE from 'three';
import { loadCarModel } from './carLoader.js';

export const DEFAULT_DEMO_ROOM = {
  id: 'room_01',
  name: 'Room 01 - フリーラン',
  mapFile: 'maps/circuit_01.json',
  mapName: 'Sunset Circuit',
  maxPlayers: 8,
  playerCount: 0
};

function createNameTagSprite(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'rgba(10, 14, 24, 0.78)';
  ctx.beginPath();
  ctx.roundRect(12, 10, 232, 44, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 24px Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.slice(0, 14), 128, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(3.2, 0.8, 1);
  sprite.position.set(0, 2.4, 0);
  return sprite;
}

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + diff * t;
}

export class MultiplayerClient {
  constructor({ scene, onStatusChange, onRoomsUpdate, onPlayerCountChange }) {
    this.scene = scene;
    this.onStatusChange = onStatusChange;
    this.onRoomsUpdate = onRoomsUpdate;
    this.onPlayerCountChange = onPlayerCountChange;

    this.mode = 'offline'; // 'ws' | 'local' | 'offline'
    this.ws = null;
    this.channel = null;
    this.localId = `local_${Math.random().toString(36).slice(2, 8)}`;
    this.activeRoom = null;
    this.playerName = 'Driver';
    this.rooms = [{ ...DEFAULT_DEMO_ROOM }];

    this.remotePlayers = new Map(); // id -> { id, name, model, targetPos, targetYaw, targetSteer, targetWheelSpin, lastSeen }
    this.lastSendTime = 0;
  }

  isInRoom() {
    return this.activeRoom !== null;
  }

  getPlayerCount() {
    return this.activeRoom ? this.remotePlayers.size + 1 : 0;
  }

  /**
   * Connects to WebSocket server; falls back to BroadcastChannel for local multi-tab testing.
   */
  connect(serverUrl = 'ws://localhost:8080') {
    this.disconnectTransport();
    this.onStatusChange?.('接続中...', 'connecting');

    return new Promise((resolve) => {
      let settled = false;
      const finish = (mode) => {
        if (settled) return;
        settled = true;
        resolve(mode);
      };

      try {
        const ws = new WebSocket(serverUrl);
        this.ws = ws;

        const timeout = setTimeout(() => {
          if (ws.readyState !== WebSocket.OPEN) {
            ws.close();
            this.enableLocalChannelFallback();
            finish('local');
          }
        }, 2000);

        ws.addEventListener('open', () => {
          clearTimeout(timeout);
          this.mode = 'ws';
          this.onStatusChange?.(`WebSocket接続済み (${serverUrl})`, 'ws');
          ws.send(JSON.stringify({ type: 'list_rooms' }));
          finish('ws');
        });

        ws.addEventListener('message', (ev) => {
          this.handleWsMessage(ev.data);
        });

        ws.addEventListener('close', () => {
          clearTimeout(timeout);
          if (!settled) {
            this.enableLocalChannelFallback();
            finish('local');
          } else if (this.mode === 'ws') {
            this.mode = 'offline';
            this.onStatusChange?.('WebSocket切断', 'offline');
          }
        });

        ws.addEventListener('error', () => {
          // Close event will trigger fallback
        });
      } catch {
        this.enableLocalChannelFallback();
        finish('local');
      }
    });
  }

  enableLocalChannelFallback() {
    this.mode = 'local';
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel('universal_racing_room_01');
      this.channel.onmessage = (ev) => this.handleLocalMessage(ev.data);
    }
    this.rooms = [{ ...DEFAULT_DEMO_ROOM, playerCount: this.remotePlayers.size }];
    this.onStatusChange?.(
      'ローカル同期モード (別タブで開くと対戦テスト可 / 本格WebSocketは node server/ws-server.js を起動)',
      'local'
    );
    this.onRoomsUpdate?.(this.rooms);
  }

  disconnectTransport() {
    this.leaveRoom();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    if (this.channel) {
      try {
        this.channel.close();
      } catch {}
      this.channel = null;
    }
    this.mode = 'offline';
  }

  async joinRoom(room, { name, carId, fallbackColor }) {
    this.clearRemotePlayers();
    this.activeRoom = room;
    this.playerName = name || 'Driver';

    if (this.mode === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'join',
          roomId: room.id,
          name: this.playerName,
          carId,
          fallbackColor
        })
      );
    } else if (this.mode === 'local' && this.channel) {
      this.channel.postMessage({
        type: 'join',
        roomId: room.id,
        id: this.localId,
        name: this.playerName,
        carId,
        fallbackColor
      });
    }
    this.onPlayerCountChange?.(this.getPlayerCount());
  }

  leaveRoom() {
    if (!this.activeRoom) return;
    if (this.mode === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'leave' }));
    } else if (this.mode === 'local' && this.channel) {
      this.channel.postMessage({
        type: 'leave',
        roomId: this.activeRoom.id,
        id: this.localId
      });
    }
    this.activeRoom = null;
    this.clearRemotePlayers();
    this.onPlayerCountChange?.(0);
  }

  handleWsMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === 'welcome') {
      this.localId = msg.id;
      if (Array.isArray(msg.rooms)) {
        this.rooms = msg.rooms;
        this.onRoomsUpdate?.(this.rooms);
      }
      return;
    }

    if (msg.type === 'rooms' && Array.isArray(msg.rooms)) {
      this.rooms = msg.rooms;
      this.onRoomsUpdate?.(this.rooms);
      return;
    }

    if (msg.type === 'joined') {
      this.localId = msg.playerId;
      for (const p of msg.players || []) {
        this.ensureRemotePlayer(p);
      }
      this.onPlayerCountChange?.(this.getPlayerCount());
      return;
    }

    if (msg.type === 'player_joined' && msg.player) {
      this.ensureRemotePlayer(msg.player);
      this.onPlayerCountChange?.(this.getPlayerCount());
      return;
    }

    if (msg.type === 'player_left') {
      this.removeRemotePlayer(msg.id);
      this.onPlayerCountChange?.(this.getPlayerCount());
      return;
    }

    if (msg.type === 'player_state') {
      const rp = this.remotePlayers.get(msg.id);
      if (rp) {
        rp.targetPos.set(msg.x, msg.y, msg.z);
        rp.targetYaw = msg.yaw;
        rp.targetSteer = msg.steer || 0;
        rp.targetWheelSpin = msg.wheelSpin || 0;
        rp.lastSeen = performance.now();
      }
    }
  }

  handleLocalMessage(msg) {
    if (!msg || msg.id === this.localId) return;
    if (!this.activeRoom || msg.roomId !== this.activeRoom.id) return;

    if (msg.type === 'leave') {
      this.removeRemotePlayer(msg.id);
      this.onPlayerCountChange?.(this.getPlayerCount());
      return;
    }

    if (msg.type === 'join' || msg.type === 'state') {
      if (!this.remotePlayers.has(msg.id)) {
        this.ensureRemotePlayer({
          id: msg.id,
          name: msg.name || 'Player',
          fallbackColor: msg.fallbackColor || '#38bdf8',
          state: msg.state || { x: msg.x || 0, y: msg.y || 0, z: msg.z || 0, yaw: msg.yaw || 0 }
        });
        this.onPlayerCountChange?.(this.getPlayerCount());
      }
      const rp = this.remotePlayers.get(msg.id);
      if (rp && msg.type === 'state') {
        rp.targetPos.set(msg.x, msg.y, msg.z);
        rp.targetYaw = msg.yaw;
        rp.targetSteer = msg.steer || 0;
        rp.targetWheelSpin = msg.wheelSpin || 0;
        rp.lastSeen = performance.now();
      }
    }
  }

  async ensureRemotePlayer(playerInfo) {
    if (this.remotePlayers.has(playerInfo.id)) return;

    const entry = {
      id: playerInfo.id,
      name: playerInfo.name || 'Driver',
      model: null,
      targetPos: new THREE.Vector3(
        playerInfo.state?.x || 0,
        playerInfo.state?.y || 0,
        playerInfo.state?.z || 0
      ),
      targetYaw: playerInfo.state?.yaw || 0,
      targetSteer: 0,
      targetWheelSpin: 0,
      lastSeen: performance.now()
    };
    this.remotePlayers.set(playerInfo.id, entry);

    const model = await loadCarModel({
      modelConfig: null,
      fallbackColor: playerInfo.fallbackColor || '#38bdf8'
    });

    // Player might have left while model was loading
    if (!this.remotePlayers.has(playerInfo.id)) return;

    model.mesh.add(createNameTagSprite(entry.name));
    model.mesh.position.copy(entry.targetPos);
    model.mesh.rotation.y = entry.targetYaw;
    this.scene.add(model.mesh);
    entry.model = model;
  }

  removeRemotePlayer(id) {
    const rp = this.remotePlayers.get(id);
    if (!rp) return;
    if (rp.model) {
      this.scene.remove(rp.model.mesh);
    }
    this.remotePlayers.delete(id);
  }

  clearRemotePlayers() {
    for (const rp of this.remotePlayers.values()) {
      if (rp.model) {
        this.scene.remove(rp.model.mesh);
      }
    }
    this.remotePlayers.clear();
  }

  /**
   * Sends local physics state at ~20Hz and smoothly interpolates remote players at 60Hz.
   */
  update(dt, now, physics, fallbackColor) {
    if (!this.activeRoom) return;

    // Send local state every 50ms
    if (now - this.lastSendTime >= 50) {
      this.lastSendTime = now;
      const payload = {
        type: 'state',
        roomId: this.activeRoom.id,
        id: this.localId,
        name: this.playerName,
        fallbackColor,
        x: physics.position.x,
        y: physics.position.y,
        z: physics.position.z,
        yaw: physics.yaw,
        steer: physics.steerAngle,
        wheelSpin: physics.wheelSpin,
        speed: physics.speed
      };

      if (this.mode === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(payload));
      } else if (this.mode === 'local' && this.channel) {
        this.channel.postMessage(payload);
      }
    }

    // Interpolate remote player meshes
    const lerpAlpha = Math.min(1, dt * 12);
    for (const [id, rp] of this.remotePlayers.entries()) {
      if (this.mode === 'local' && now - rp.lastSeen > 4000) {
        this.removeRemotePlayer(id);
        this.onPlayerCountChange?.(this.getPlayerCount());
        continue;
      }
      if (!rp.model) continue;
      rp.model.mesh.position.lerp(rp.targetPos, lerpAlpha);
      rp.model.mesh.rotation.y = lerpAngle(rp.model.mesh.rotation.y, rp.targetYaw, lerpAlpha);
      for (const pivot of rp.model.frontPivots) {
        pivot.rotation.y = rp.targetSteer;
      }
      for (const wheel of rp.model.wheelMeshes) {
        wheel.rotation.x = rp.targetWheelSpin;
      }
    }
  }
}
