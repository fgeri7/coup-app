import test from "node:test";
import assert from "node:assert/strict";
import { CoupRoom } from "./index.js";

function fixture() {
  const values = new Map();
  const alarms = [];
  const storage = {
    async get(key) { return values.get(key); },
    async put(key, value) { values.set(key, structuredClone(value)); },
    async delete(key) { values.delete(key); },
    async deleteAll() { values.clear(); },
    async setAlarm(time) { alarms.push(time); },
    async deleteAlarm() { alarms.length = 0; }
  };
  const ctx = { storage, getWebSockets() { return []; }, async blockConcurrencyWhile(callback) { return callback(); } };
  return { room: new CoupRoom(ctx, { FIREBASE_PROJECT_ID: "coup-game-490ba" }), values, alarms };
}

test("authoritative room lifecycle keeps private hands isolated and supports rejoin", async () => {
  const { room } = fixture();
  assert.equal((await room.create("uid-anna", { name: "Anna" })).status, 200);
  assert.equal((await room.join("uid-bence", { name: "Bence" })).status, 200);
  assert.equal((await room.join("uid-bence", { name: "Bence" })).status, 200);
  assert.equal((await room.start("uid-anna")).status, 200);
  const anna = await (await room.fetchSnapshotForTest?.("uid-anna") || room.snapshot("uid-anna")).json();
  const bence = await room.snapshot("uid-bence").json();
  assert.equal(anna.status, "playing");
  assert.equal(anna.hand.length, 2);
  assert.equal(bence.hand.length, 2);
  assert.deepEqual(anna.hand, room.data.hands["uid-anna"]);
  assert.deepEqual(bence.hand, room.data.hands["uid-bence"]);
  assert.equal(Object.hasOwn(anna, "deck"), false);
  assert.equal(Object.hasOwn(anna, "hands"), false);
});

test("income resolves immediately and server rejects stale or out-of-turn actions", async () => {
  const { room } = fixture();
  await room.create("uid-anna", { name: "Anna" });
  await room.join("uid-bence", { name: "Bence" });
  await room.start("uid-anna");
  const game = room.data.game;
  const intent = { protocol: 1, gameId: game.gameId, actorUid: "uid-anna",
    baseRevision: game.revision, action: "income", targetUid: null, payload: null };
  assert.equal((await room.action("uid-anna", intent)).status, 200);
  assert.equal(room.data.game.players[0].coins, 3);
  assert.equal(room.data.game.turnUid, "uid-bence");
  assert.equal((await room.action("uid-anna", { ...intent, baseRevision: room.data.game.revision })).status, 400);
});

test("reaction window resolves tax only after the eligible opponent passes", async () => {
  const { room } = fixture();
  await room.create("uid-anna", { name: "Anna" });
  await room.join("uid-bence", { name: "Bence" });
  await room.start("uid-anna");
  let game = room.data.game;
  const started = await room.action("uid-anna", {
    protocol: 1, gameId: game.gameId, actorUid: "uid-anna",
    baseRevision: game.revision, action: "tax", targetUid: null, payload: null
  });
  assert.equal(started.status, 200);
  game = room.data.game;
  assert.equal(game.players[0].coins, 2);
  assert.equal(room.snapshot("uid-bence").status, 200);
  assert.deepEqual(room.data.responded, []);
  const passed = await room.respond("uid-bence", {
    protocol: 1, gameId: game.gameId, actorUid: "uid-bence",
    baseRevision: game.revision, kind: "pass"
  });
  assert.equal(passed.status, 200);
  assert.equal(room.data.game.players[0].coins, 5);
  assert.equal(room.data.game.pending, null);
  assert.equal(room.data.game.turnUid, "uid-bence");
});

test("exchange challenge and private selection are completed by the server", async () => {
  const { room } = fixture();
  await room.create("uid-anna", { name: "Anna" });
  await room.join("uid-bence", { name: "Bence" });
  await room.start("uid-anna");
  let game = room.data.game;
  await room.action("uid-anna", {
    protocol: 1, gameId: game.gameId, actorUid: "uid-anna",
    baseRevision: game.revision, action: "exchange", targetUid: null, payload: null
  });
  game = room.data.game;
  const pass = await room.respond("uid-bence", {
    protocol: 1, gameId: game.gameId, actorUid: "uid-bence",
    baseRevision: game.revision, kind: "pass"
  });
  assert.equal(pass.status, 200);
  assert.equal(room.data.game.pending.phase, "exchange-select");
  const options = room.data.exchangeOptions.cards;
  assert.equal(options.length, 4);
  game = room.data.game;
  const selected = await room.respond("uid-anna", {
    protocol: 1, gameId: game.gameId, actorUid: "uid-anna",
    baseRevision: game.revision, kind: "exchange", selectedIndexes: [0,1]
  });
  assert.equal(selected.status, 200);
  assert.equal(room.data.game.pending, null);
  assert.equal(room.data.hands["uid-anna"].filter(Boolean).length, 2);
});
