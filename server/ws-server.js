/**
 * Zero-dependency RFC 6455 WebSocket relay server for UniversalRacing.
 * Run with: node server/ws-server.js
 */
const http = require('http');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 8080;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const ROOMS = [
  {
    id: 'room_01',
    name: 'Room 01 - フリーラン',
    mapFile: 'maps/circuit_01.json',
    mapName: 'Sunset Circuit',
    maxPlayers: 8
  }
];

let nextClientId = 1;
const clients = new Map(); // id -> client

function encodeTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendJson(client, obj) {
  if (!client.socket || client.socket.destroyed || !client.socket.writable) return;
  try {
    client.socket.write(encodeTextFrame(JSON.stringify(obj)));
  } catch {
    // Ignore broken pipe
  }
}

function getRoomSummaries() {
  return ROOMS.map((r) => {
    let playerCount = 0;
    for (const c of clients.values()) {
      if (c.roomId === r.id) playerCount++;
    }
    return { ...r, playerCount };
  });
}

function broadcastToRoom(roomId, obj, excludeId = null) {
  for (const c of clients.values()) {
    if (c.roomId === roomId && c.id !== excludeId) {
      sendJson(c, obj);
    }
  }
}

function broadcastRoomsToLobby() {
  const rooms = getRoomSummaries();
  for (const c of clients.values()) {
    if (!c.roomId) {
      sendJson(c, { type: 'rooms', rooms });
    }
  }
}

function leaveCurrentRoom(client) {
  if (!client.roomId) return;
  const oldRoom = client.roomId;
  client.roomId = null;
  broadcastToRoom(oldRoom, { type: 'player_left', id: client.id }, client.id);
  broadcastRoomsToLobby();
}

function handleMessage(client, rawText) {
  let msg;
  try {
    msg = JSON.parse(rawText);
  } catch {
    return;
  }

  if (msg.type === 'list_rooms') {
    sendJson(client, { type: 'rooms', rooms: getRoomSummaries() });
    return;
  }

  if (msg.type === 'join') {
    const room = ROOMS.find((r) => r.id === msg.roomId) || ROOMS[0];
    leaveCurrentRoom(client);

    client.roomId = room.id;
    client.name = String(msg.name || `Player ${client.id}`).slice(0, 18);
    client.carId = msg.carId || 'itasha_fr';
    client.fallbackColor = msg.fallbackColor || '#38bdf8';
    client.state = { x: 0, y: 0, z: 0, yaw: 0, steer: 0, wheelSpin: 0, speed: 0 };

    const existingPlayers = [];
    for (const other of clients.values()) {
      if (other.roomId === room.id && other.id !== client.id) {
        existingPlayers.push({
          id: other.id,
          name: other.name,
          carId: other.carId,
          fallbackColor: other.fallbackColor,
          state: other.state
        });
      }
    }

    sendJson(client, {
      type: 'joined',
      playerId: client.id,
      room,
      players: existingPlayers
    });

    broadcastToRoom(
      room.id,
      {
        type: 'player_joined',
        player: {
          id: client.id,
          name: client.name,
          carId: client.carId,
          fallbackColor: client.fallbackColor,
          state: client.state
        }
      },
      client.id
    );
    broadcastRoomsToLobby();
    return;
  }

  if (msg.type === 'state' && client.roomId) {
    client.state = {
      x: Number(msg.x) || 0,
      y: Number(msg.y) || 0,
      z: Number(msg.z) || 0,
      yaw: Number(msg.yaw) || 0,
      steer: Number(msg.steer) || 0,
      wheelSpin: Number(msg.wheelSpin) || 0,
      speed: Number(msg.speed) || 0
    };
    broadcastToRoom(
      client.roomId,
      {
        type: 'player_state',
        id: client.id,
        ...client.state
      },
      client.id
    );
    return;
  }

  if (msg.type === 'leave') {
    leaveCurrentRoom(client);
  }
}

function parseFrames(client) {
  while (client.buffer.length >= 2) {
    const b0 = client.buffer[0];
    const b1 = client.buffer[1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let offset = 2;

    if (payloadLen === 126) {
      if (client.buffer.length < 4) return;
      payloadLen = client.buffer.readUInt16BE(2);
      offset = 4;
    } else if (payloadLen === 127) {
      if (client.buffer.length < 10) return;
      payloadLen = Number(client.buffer.readBigUInt64BE(2));
      offset = 10;
    }

    const maskLen = masked ? 4 : 0;
    if (client.buffer.length < offset + maskLen + payloadLen) return;

    const maskKey = masked ? client.buffer.subarray(offset, offset + 4) : null;
    offset += maskLen;

    const payload = Buffer.alloc(payloadLen);
    for (let i = 0; i < payloadLen; i++) {
      payload[i] = masked
        ? client.buffer[offset + i] ^ maskKey[i % 4]
        : client.buffer[offset + i];
    }

    client.buffer = client.buffer.subarray(offset + payloadLen);

    if (opcode === 0x8) {
      // Close frame
      client.socket.end();
      return;
    }
    if (opcode === 0x9) {
      // Ping -> Pong
      const pong = Buffer.concat([Buffer.from([0x8a, payload.length]), payload]);
      client.socket.write(pong);
      continue;
    }
    if (opcode === 0x1) {
      handleMessage(client, payload.toString('utf8'));
    }
  }
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('UniversalRacing WebSocket Server is running.\n');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash('sha1')
    .update(key + WS_GUID)
    .digest('base64');

  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      ''
    ].join('\r\n')
  );

  const client = {
    id: `p_${nextClientId++}`,
    socket,
    buffer: Buffer.alloc(0),
    roomId: null,
    name: 'Driver',
    carId: 'itasha_fr',
    fallbackColor: '#38bdf8',
    state: null
  };
  clients.set(client.id, client);

  sendJson(client, { type: 'welcome', id: client.id, rooms: getRoomSummaries() });

  socket.on('data', (chunk) => {
    client.buffer = Buffer.concat([client.buffer, chunk]);
    parseFrames(client);
  });

  const cleanup = () => {
    leaveCurrentRoom(client);
    clients.delete(client.id);
  };

  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

server.listen(PORT, () => {
  console.log(`[UniversalRacing] WebSocket server listening on ws://localhost:${PORT}`);
});
