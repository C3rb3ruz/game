'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('./server');

function next(socket, event, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeout);
    function onEvent(value) {
      clearTimeout(timer);
      resolve(value);
    }
    socket.once(event, onEvent);
  });
}

test('rooms join, start, and relay private game traffic to the right players', async t => {
  const { server, io } = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}`;
  let host;
  let guest;
  t.after(async () => {
    if (host) host.disconnect();
    if (guest) guest.disconnect();
    await new Promise(resolve => io.close(resolve));
  });

  const health = await fetch(`${url}/health`);
  assert.deepEqual(await health.json(), { ok: true, rooms: 0 });
  const gamePage = await fetch(url);
  assert.equal(gamePage.status, 200);
  assert.match(await gamePage.text(), /<title>Last Fish<\/title>/);

  host = connect(url, { transports: ['websocket'] });
  guest = connect(url, { transports: ['websocket'] });
  await Promise.all([next(host, 'connect'), next(guest, 'connect')]);

  const hostJoined = next(host, 'room:joined');
  const hostRoom = next(host, 'room:state');
  host.emit('room:create', { name: 'Host' });
  const [hostIdentity, lobby] = await Promise.all([hostJoined, hostRoom]);
  assert.match(lobby.code, /^[A-HJ-NP-Z2-9]{6}$/);

  const guestJoined = next(guest, 'room:joined');
  const hostUpdated = next(host, 'room:state');
  const guestLobby = next(guest, 'room:state');
  guest.emit('room:join', { name: 'Guest', code: lobby.code.toLowerCase() });
  const [guestIdentity] = await Promise.all([guestJoined, hostUpdated, guestLobby]);

  const hostChosen = next(host, 'room:state');
  const guestChosen = next(guest, 'room:state');
  host.emit('room:character', { champion: 'audra' });
  await Promise.all([hostChosen, guestChosen]);
  const hostChosenAgain = next(host, 'room:state');
  const guestChosenAgain = next(guest, 'room:state');
  guest.emit('room:character', { champion: 'river' });
  await Promise.all([hostChosenAgain, guestChosenAgain]);

  const hostStarted = next(host, 'room:started');
  const guestStarted = next(guest, 'room:started');
  host.emit('room:start');
  const [hostGame, guestGame] = await Promise.all([hostStarted, guestStarted]);
  assert.equal(hostGame.players.length, 2);
  assert.equal(guestGame.started, true);

  const guestState = next(guest, 'game:state');
  host.emit('game:state', { [guestIdentity.playerId]: { hand: ['private'] } });
  assert.deepEqual(await guestState, { hand: ['private'] });

  const guestPrompt = next(guest, 'game:prompt');
  const hostileTitle = '<img src=x onerror=alert(1)>';
  const hostileLabel = '<svg onload=alert(1)>';
  host.emit('game:prompt', {
    playerId: guestIdentity.playerId,
    promptId: 'choice-1',
    prompt: {
      title: hostileTitle,
      options: [
        { label: hostileLabel, card: { id: 'known-card', uid: 7, name: '<script>bad</script>' } },
        { label: 'No' }
      ]
    }
  });
  assert.deepEqual(await guestPrompt, {
    promptId: 'choice-1',
    title: hostileTitle,
    sub: '',
    options: [
      { label: hostileLabel, card: { id: 'known-card', uid: 7 } },
      { label: 'No', card: null }
    ]
  });

  const hostReply = next(host, 'game:prompt-reply');
  guest.emit('game:prompt-reply', { promptId: 'choice-1', index: 1 });
  assert.deepEqual(await hostReply, { promptId: 'choice-1', index: 1 });

  const guestPromptCancelled = next(guest, 'game:prompt-cancel');
  host.emit('game:prompt', {
    playerId: guestIdentity.playerId,
    promptId: 'choice-2',
    prompt: { title: 'Choose again', options: [{ label: 'First' }] }
  });
  await next(guest, 'game:prompt');
  host.emit('game:prompt-cancel', { promptId: 'choice-2' });
  assert.deepEqual(await guestPromptCancelled, { promptId: 'choice-2' });

  const hostAction = next(host, 'game:action');
  guest.emit('game:action', { type: 'end' });
  assert.deepEqual(await hostAction, {
    playerId: guestIdentity.playerId,
    action: { type: 'end' }
  });
  assert.notEqual(hostIdentity.playerId, guestIdentity.playerId);
});
