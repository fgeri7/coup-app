import test from "node:test";
import assert from "node:assert/strict";
import {
  createOnlineState,
  privateOnlineHand,
  publicOnlineState,
  validateOnlineIntent,
  validateOnlineState
} from "./online-engine.mjs";

const players = [
  { uid: "user-host-0001", name: "Anna" },
  { uid: "user-guest-002", name: "Bence" }
];
const deck = ["duke", "duke", "captain", "captain", "assassin", "assassin", "ambassador", "ambassador", "contessa", "contessa", "contessa"];
const hands = [["duke", "captain"], ["assassin", "ambassador"]];
const state = () => createOnlineState(players, deck, hands, players[0].uid, "game-12345678");

test("online state starts with public metadata and no private card data", () => {
  const initial = state();
  assert.equal(validateOnlineState(initial), true);
  assert.equal(initial.players.length, 2);
  assert.equal(initial.deckCount, 11);
  assert.equal(Object.hasOwn(initial, "hands"), false);
  assert.equal(Object.hasOwn(initial, "deck"), false);
  assert.deepEqual(publicOnlineState(initial), initial);
});

test("online setup rejects duplicate identities, invalid hands and incomplete decks", () => {
  assert.throws(() => createOnlineState([players[0], players[0]], deck, hands, players[0].uid, "game-12345678"));
  assert.throws(() => createOnlineState(players, ["duke"], hands, players[0].uid, "game-12345678"));
  assert.throws(() => createOnlineState(players, deck, [["duke"], ["assassin", "captain"]], players[0].uid, "game-12345678"));
  assert.throws(() => createOnlineState(players, deck, hands, "not-a-player", "game-12345678"));
});

test("private hand projection exposes only the requested player's cards", () => {
  const privateHands = {
    "user-host-0001": ["duke", "captain"],
    "user-guest-002": ["assassin", "ambassador"]
  };
  assert.deepEqual(privateOnlineHand(privateHands, "user-host-0001"), ["duke", "captain"]);
  assert.deepEqual(privateOnlineHand(privateHands, "user-guest-002"), ["assassin", "ambassador"]);
  assert.throws(() => privateOnlineHand(privateHands, "unknown-user"));
});

test("online action intents require the active player and current revision", () => {
  const initial = state();
  const intent = {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "income", targetUid: null, payload: null
  };
  assert.equal(validateOnlineIntent(intent, initial, players[0].uid), true);
  assert.throws(() => validateOnlineIntent({ ...intent, baseRevision: 0 }, initial, players[0].uid));
  assert.throws(() => validateOnlineIntent(intent, initial, players[1].uid));
  assert.throws(() => validateOnlineIntent({ ...intent, payload: { coins: 999 } }, initial, players[0].uid));
});

test("targeted online actions require a living opponent; untargeted actions reject targets", () => {
  const initial = state();
  const base = {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "steal", targetUid: players[1].uid, payload: null
  };
  assert.equal(validateOnlineIntent(base, initial, players[0].uid), true);
  assert.throws(() => validateOnlineIntent({ ...base, targetUid: players[0].uid }, initial, players[0].uid));
  assert.throws(() => validateOnlineIntent({ ...base, action: "income" }, initial, players[0].uid));
});
