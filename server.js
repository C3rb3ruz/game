'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomInt } = require('node:crypto');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT) || 3000;
const ROOM_CODE_LENGTH = 6;
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_PLAYERS = 6;
const CHAMPIONS = new Set([
  'audra', 'river', 'tarmon', 'zara', 'kian', 'joana', 'soraya', 'elis'
]);
const rooms = new Map();

function makeRoomCode() {
  let code;
  do {
    code = Array.from({ length: ROOM_CODE_LENGTH }, () =>
      ROOM_CODE_CHARS[randomInt(ROOM_CODE_CHARS.length)]
    ).join('');
  } while (rooms.has(code));
  return code;
}

function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFKC').replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/\s+/g, ' ').trim().slice(0, 16);
}

function publicRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    started: room.started,
    players: [...room.players.values()].map(({ id, name, champion }) => ({
      id, name, champion
    }))
  };
}

function sendRoomState(io, room) {
  io.to(room.code).emit('room:state', publicRoom(room));
}

function removePlayer(io, socket, { notify = true } = {}) {
  const code = socket.data.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  socket.data.roomCode = null;
  if (!room) return;

  if (room.hostId === socket.id) {
    if (notify) socket.to(code).emit('room:closed', { reason: 'The host left the room.' });
    for (const player of room.players.values()) {
      const peer = io.sockets.sockets.get(player.id);
      if (peer) {
        peer.leave(code);
        peer.data.roomCode = null;
      }
    }
    rooms.delete(code);
    return;
  }

  room.players.delete(socket.id);
  socket.leave(code);
  for (const [promptId, prompt] of room.pendingPrompts) {
    if (prompt.playerId === socket.id) {
      room.pendingPrompts.delete(promptId);
      io.to(room.hostId).emit('game:prompt-disconnected', { promptId });
    }
  }
  sendRoomState(io, room);
}

function createServer() {
  const htmlPath = path.join(__dirname, 'Last_Fish.html');
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/health') {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ ok: true, rooms: rooms.size }));
      return;
    }
    if (pathname === '/' || pathname === '/Last_Fish.html') {
      const stream = fs.createReadStream(htmlPath);
      stream.on('error', error => {
        console.error('Could not read Last_Fish.html:', error);
        if (!response.headersSent) {
          response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        }
        response.end('Could not load Last_Fish.html');
      });
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      stream.pipe(response);
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  });
  const io = new Server(server);

  io.on('connection', socket => {
    socket.on('room:create', payload => {
      if (socket.data.roomCode) return socket.emit('room:error', { message: 'Leave your current room first.' });
      const name = cleanName(payload && payload.name);
      if (!name) return socket.emit('room:error', { message: 'Enter a name (up to 16 letters or numbers).' });
      const code = makeRoomCode();
      const room = {
        code,
        hostId: socket.id,
        started: false,
        players: new Map([[socket.id, { id: socket.id, name, champion: null }]]),
        pendingPrompts: new Map()
      };
      rooms.set(code, room);
      socket.data.roomCode = code;
      socket.join(code);
      socket.emit('room:joined', { playerId: socket.id });
      sendRoomState(io, room);
    });

    socket.on('room:join', payload => {
      if (socket.data.roomCode) return socket.emit('room:error', { message: 'Leave your current room first.' });
      const code = typeof (payload && payload.code) === 'string'
        ? payload.code.trim().toUpperCase() : '';
      const name = cleanName(payload && payload.name);
      const room = rooms.get(code);
      if (!name) return socket.emit('room:error', { message: 'Enter a name (up to 16 letters or numbers).' });
      if (!room) return socket.emit('room:error', { message: 'Room not found. Check the code and try again.' });
      if (room.started) return socket.emit('room:error', { message: 'That game has already started.' });
      if (room.players.size >= MAX_PLAYERS) return socket.emit('room:error', { message: 'That room is full (maximum 6 players).' });
      socket.data.roomCode = code;
      room.players.set(socket.id, { id: socket.id, name, champion: null });
      socket.join(code);
      socket.emit('room:joined', { playerId: socket.id });
      sendRoomState(io, room);
    });

    socket.on('room:character', payload => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || room.started) return;
      const champion = payload && payload.champion;
      const player = room.players.get(socket.id);
      if (!player) return;
      if (!CHAMPIONS.has(champion)) return socket.emit('room:error', { message: 'Choose a valid champion.' });
      if ([...room.players.values()].some(p => p.id !== socket.id && p.champion === champion)) {
        return socket.emit('room:error', { message: 'That champion is already taken.' });
      }
      player.champion = champion;
      sendRoomState(io, room);
    });

    socket.on('room:start', () => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || room.started) return;
      if (socket.id !== room.hostId) return socket.emit('room:error', { message: 'Only the host can start the game.' });
      if (room.players.size < 2) return socket.emit('room:error', { message: 'At least 2 players are needed.' });
      if ([...room.players.values()].some(player => !player.champion)) {
        return socket.emit('room:error', { message: 'Everyone must choose a champion first.' });
      }
      room.started = true;
      io.to(room.code).emit('room:started', publicRoom(room));
    });

    socket.on('game:action', action => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || !room.started || socket.id === room.hostId || !room.players.has(socket.id)) return;
      io.to(room.hostId).emit('game:action', { playerId: socket.id, action });
    });

    socket.on('game:state', snapshots => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || !room.started || socket.id !== room.hostId || !snapshots || typeof snapshots !== 'object') return;
      for (const [playerId, snapshot] of Object.entries(snapshots)) {
        if (room.players.has(playerId) && playerId !== room.hostId) {
          io.to(playerId).emit('game:state', snapshot);
        }
      }
    });

    socket.on('game:prompt', request => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || !room.started || socket.id !== room.hostId || !request) return;
      const { promptId, playerId, prompt } = request;
      const invalidPrompt = () => socket.emit('room:error', { message: 'Could not send an invalid player prompt.' });
      if (typeof promptId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(promptId) ||
          room.pendingPrompts.has(promptId) || !room.players.has(playerId) || playerId === room.hostId) {
        invalidPrompt();
        return;
      }
      if (!prompt || typeof prompt.title !== 'string' || prompt.title.length > 240 ||
          (prompt.sub != null && (typeof prompt.sub !== 'string' || prompt.sub.length > 500)) ||
          !Array.isArray(prompt.options) || prompt.options.length < 1 || prompt.options.length > 50) {
        invalidPrompt();
        return;
      }
      const options = [];
      for (const option of prompt.options) {
        if (!option || typeof option.label !== 'string' || option.label.length > 240) {
          invalidPrompt();
          return;
        }
        let card = null;
        if (option.card != null) {
          if (typeof option.card.id !== 'string' || option.card.id.length > 64 ||
              !Number.isSafeInteger(option.card.uid) || option.card.uid < 0) {
            invalidPrompt();
            return;
          }
          card = { id: option.card.id, uid: option.card.uid };
        }
        options.push({ label: option.label, card });
      }
      room.pendingPrompts.set(promptId, { playerId });
      io.to(playerId).emit('game:prompt', {
        promptId,
        title: prompt.title,
        sub: prompt.sub || '',
        options
      });
    });

    socket.on('game:prompt-reply', reply => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || !reply || typeof reply.promptId !== 'string') return;
      const pending = room.pendingPrompts.get(reply.promptId);
      if (!pending || pending.playerId !== socket.id || !Number.isInteger(reply.index)) return;
      room.pendingPrompts.delete(reply.promptId);
      io.to(room.hostId).emit('game:prompt-reply', {
        promptId: reply.promptId,
        index: reply.index
      });
    });

    socket.on('game:prompt-cancel', request => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || socket.id !== room.hostId || !request || typeof request.promptId !== 'string') return;
      const pending = room.pendingPrompts.get(request.promptId);
      if (!pending) return;
      room.pendingPrompts.delete(request.promptId);
      io.to(pending.playerId).emit('game:prompt-cancel', { promptId: request.promptId });
    });

    socket.on('room:leave', () => removePlayer(io, socket));
    socket.on('disconnect', () => removePlayer(io, socket));
  });

  return { server, io };
}

if (require.main === module) {
  const { server } = createServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Last Fish server listening on port ${PORT}`);
  });
}

module.exports = { createServer, cleanName, makeRoomCode };
