import test from "node:test";
import assert from "node:assert/strict";
import {
  beginOnlineAction,
  loseOnlineInfluence,
  resolveOnlineClaimChallenge,
  createOnlineState,
  resolveUncontestedOnlineAction,
  resolveOnlineUnchallengedAction,
  resolveOnlineTargetInfluenceLoss,
  beginOnlineExchange,
  finalizeOnlineExchange,
  beginOnlineBlock,
  resolveOnlineBlockChallenge,
  resolveOnlineUnblockedAction,
  privateOnlineHand,
  publicOnlineState,
  validateOnlineIntent,
  validateOnlineState,
  onlineResponseOrder,
  resolveOnlineUnchallengedBlock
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

test("public online state rejects private fields, duplicate names and impossible winners", () => {
  const initial = state();
  assert.throws(() => validateOnlineState({ ...initial, privateHands: { [players[0].uid]: ["duke", "captain"] } }));
  assert.throws(() => validateOnlineState({
    ...initial,
    players: initial.players.map(player => ({ ...player, name: "Anna" }))
  }));
  assert.throws(() => validateOnlineState({
    ...initial,
    status: "finished",
    turnUid: null,
    winnerUid: players[0].uid
  }));
  assert.throws(() => validateOnlineState({
    ...initial,
    players: initial.players.map(player => ({ ...player, secretRole: "duke" }))
  }));
});

test("finished games require exactly one surviving winner", () => {
  const initial = state();
  const finished = {
    ...initial,
    status: "finished",
    turnUid: null,
    winnerUid: players[0].uid,
    players: initial.players.map((player, index) => index === 1
      ? { ...player, influenceCount: 0, eliminated: true }
      : player)
  };
  assert.equal(validateOnlineState(finished), true);
  assert.throws(() => validateOnlineState({
    ...finished,
    players: finished.players.map(player => ({ ...player, eliminated: false, influenceCount: 1 }))
  }));
});


test("online income action opens and resolves a revisioned turn window", () => {
  const initial = state();
  const intent = {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "income", targetUid: null, payload: null
  };
  const pending = beginOnlineAction(initial, intent, players[0].uid);
  assert.equal(pending.pending.action, "income");
  assert.equal(pending.pending.phase, "resolve");
  assert.equal(pending.revision, initial.revision + 1);
  assert.equal(pending.players[0].coins, 2);
  assert.throws(() => beginOnlineAction(pending, intent, players[0].uid));
  const resolved = resolveUncontestedOnlineAction(pending);
  assert.equal(resolved.players[0].coins, 3);
  assert.equal(resolved.pending, null);
  assert.equal(resolved.turnUid, players[1].uid);
  assert.equal(resolved.turnNumber, 2);
  assert.equal(resolved.revision, initial.revision + 2);
});

test("online assassination and coup reserve their costs when the action begins", () => {
  const initial = {
    ...state(),
    players: state().players.map((player, index) => index === 0 ? { ...player, coins: 3 } : player)
  };
  const assassination = {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "assassinate", targetUid: players[1].uid, payload: null
  };
  const started = beginOnlineAction(initial, assassination, players[0].uid);
  assert.equal(started.players[0].coins, 0);
  assert.equal(started.pending.claim, "assassin");
  assert.equal(started.pending.phase, "responses");
  assert.throws(() => beginOnlineAction(initial, {
    ...assassination, action: "coup"
  }, players[0].uid), /Nincs elég érme/);
});

test("online pending windows reject client-supplied private fields and malformed reactions", () => {
  const initial = state();
  const intent = {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "tax", targetUid: null, payload: null
  };
  const pending = beginOnlineAction(initial, intent, players[0].uid);
  assert.throws(() => validateOnlineState({
    ...pending,
    pending: { ...pending.pending, privateHand: ["duke", "captain"] }
  }));
  assert.throws(() => validateOnlineState({
    ...pending,
    pending: { ...pending.pending, actorUid: players[1].uid }
  }));
});


test("online intents enforce assassination affordability and the mandatory coup at ten coins", () => {
  const initial = state();
  const base = {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "assassinate", targetUid: players[1].uid, payload: null
  };
  assert.throws(() => validateOnlineIntent(base, initial, players[0].uid), /nem szabályos|Nincs elég érme/);
  const wealthy = {
    ...initial,
    players: initial.players.map((player, index) => index === 0 ? { ...player, coins: 10 } : player)
  };
  for (const action of ["income", "aid", "tax", "steal", "exchange", "assassinate"]) {
    const targetUid = ["steal", "assassinate"].includes(action) ? players[1].uid : null;
    assert.throws(() => validateOnlineIntent({
      ...base, action, targetUid, baseRevision: wealthy.revision
    }, wealthy, players[0].uid), /puccsot kell indítani/);
  }
  assert.equal(validateOnlineIntent({
    ...base, action: "coup", baseRevision: wealthy.revision
  }, wealthy, players[0].uid), true);
});


test("online influence loss updates private and public state atomically without exposing cards", () => {
  const initial = state();
  const privateHands = {
    [players[0].uid]: ["duke", "captain"],
    [players[1].uid]: ["assassin", "ambassador"]
  };
  const result = loseOnlineInfluence(initial, privateHands, players[1].uid, 0);
  assert.deepEqual(result.handsByUid[players[1].uid], [null, "ambassador"]);
  assert.equal(result.state.players[1].influenceCount, 1);
  assert.equal(result.state.players[1].eliminated, false);
  assert.equal(result.state.revision, initial.revision + 1);
  assert.deepEqual(privateHands[players[1].uid], ["assassin", "ambassador"]);
  assert.equal(Object.hasOwn(result.state, "handsByUid"), false);
  assert.equal(initial.players[1].influenceCount, 2);
});

test("last online influence loss ends the game and clears pending actions", () => {
  const initial = state();
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "tax", targetUid: null, payload: null
  }, players[0].uid);
  const privateHands = {
    [players[0].uid]: ["duke", "captain"],
    [players[1].uid]: ["assassin", "ambassador"]
  };
  const first = loseOnlineInfluence(pending, privateHands, players[1].uid, 0);
  const final = loseOnlineInfluence(first.state, first.handsByUid, players[1].uid, 1);
  assert.equal(final.state.status, "finished");
  assert.equal(final.state.winnerUid, players[0].uid);
  assert.equal(final.state.turnUid, null);
  assert.equal(final.state.pending, null);
  assert.equal(final.state.players[1].eliminated, true);
  assert.equal(validateOnlineState(final.state), true);
});


test("online claim challenge validates real private cards and replaces a truthful claimant card", () => {
  const initial = state();
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "tax", targetUid: null, payload: null
  }, players[0].uid);
  const privateHands = {
    [players[0].uid]: ["duke", "captain"],
    [players[1].uid]: ["assassin", "ambassador"]
  };
  const result = resolveOnlineClaimChallenge(pending, privateHands, deck, players[1].uid, 0, () => 0.4);
  assert.equal(result.outcome, "claim-upheld");
  assert.notEqual(result.handsByUid[players[0].uid][0], "duke");
  assert.equal(result.handsByUid[players[1].uid][0], null);
  assert.equal(result.state.players[0].coins, 5);
  assert.equal(result.state.players[1].influenceCount, 1);
  assert.equal(result.state.turnUid, players[1].uid);
  assert.equal(result.state.pending, null);
  assert.equal(result.deck.length, deck.length);
});

test("online false claim challenge makes claimant lose influence and cancels the action", () => {
  const initial = state();
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "tax", targetUid: null, payload: null
  }, players[0].uid);
  const privateHands = {
    [players[0].uid]: ["captain", "ambassador"],
    [players[1].uid]: ["assassin", "contessa"]
  };
  const result = resolveOnlineClaimChallenge(pending, privateHands, deck, players[1].uid, 1, () => 0.4);
  assert.equal(result.outcome, "claim-failed");
  assert.equal(result.handsByUid[players[0].uid].filter(Boolean).length, 1);
  assert.equal(result.state.players[0].influenceCount, 1);
  assert.equal(result.state.players[0].coins, 2);
  assert.equal(result.state.turnUid, players[1].uid);
  assert.equal(result.state.pending, null);
});


test("online foreign aid resolves only after its response window closes", () => {
  const initial = state();
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "aid", targetUid: null, payload: null
  }, players[0].uid);
  const resolved = resolveOnlineUnchallengedAction(pending);
  assert.equal(resolved.players[0].coins, 4);
  assert.equal(resolved.pending, null);
  assert.equal(resolved.turnUid, players[1].uid);
  assert.equal(resolved.turnNumber, 2);
});

test("online coup reserves its cost and resolves target influence loss atomically", () => {
  const initial = state();
  const rich = {
    ...initial,
    players: initial.players.map(player => player.uid === players[0].uid
      ? { ...player, coins: 10 } : player)
  };
  const pending = beginOnlineAction(rich, {
    protocol: 1, gameId: rich.gameId, actorUid: players[0].uid,
    baseRevision: rich.revision, action: "coup", targetUid: players[1].uid, payload: null
  }, players[0].uid);
  assert.equal(pending.players[0].coins, 3);
  const targetLoss = resolveOnlineUnchallengedAction(pending);
  const result = resolveOnlineTargetInfluenceLoss(targetLoss, {
    [players[0].uid]: ["duke", "captain"],
    [players[1].uid]: ["assassin", "ambassador"]
  }, players[1].uid, 0);
  assert.equal(result.state.players[1].influenceCount, 1);
  assert.equal(result.handsByUid[players[1].uid][0], null);
  assert.equal(result.state.turnUid, players[1].uid);
  assert.equal(result.state.pending, null);
});


test("online Ambassador exchange keeps the correct number of private cards and conserves the deck", () => {
  const initial = state();
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "exchange", targetUid: null, payload: null
  }, players[0].uid);
  const responsesClosed = resolveOnlineUnchallengedAction(pending);
  const handsByUid = {
    [players[0].uid]: ["duke", "captain"],
    [players[1].uid]: ["assassin", "ambassador"]
  };
  const started = beginOnlineExchange(responsesClosed, handsByUid, deck);
  assert.equal(started.options.length, 4);
  assert.equal(started.keepCount, 2);
  assert.equal(started.state.deckCount, deck.length - 2);
  const finished = finalizeOnlineExchange(
    started.state, handsByUid, started.deck, started.options, [0, 2], () => 0.25
  );
  assert.equal(finished.handsByUid[players[0].uid].filter(Boolean).length, 2);
  assert.equal(finished.deck.length, deck.length);
  assert.equal(finished.state.deckCount, deck.length);
  assert.equal(finished.state.pending, null);
  assert.equal(finished.state.turnUid, players[1].uid);
  const allCards = [...finished.deck, ...finished.handsByUid[players[0].uid], ...handsByUid[players[1].uid]];
  assert.equal(allCards.length, 15);
  for (const role of ["duke", "assassin", "captain", "ambassador", "contessa"]) {
    assert.equal(allCards.filter(card => card === role).length, 3);
  }
});

test("online exchange rejects malformed or duplicate private selections", () => {
  const initial = state();
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "exchange", targetUid: null, payload: null
  }, players[0].uid);
  const ready = resolveOnlineUnchallengedAction(pending);
  const privateHands = {
    [players[0].uid]: ["duke", "captain"],
    [players[1].uid]: ["assassin", "ambassador"]
  };
  const started = beginOnlineExchange(ready, privateHands, deck);
  assert.throws(() => finalizeOnlineExchange(started.state, privateHands, started.deck, started.options, [0, 0]));
});


test("online foreign-aid block can be challenged and a false block gives aid to the actor", () => {
  const roster = [
    { uid: "host-00000001", name: "Anna" },
    { uid: "guest-00000002", name: "Bence" },
    { uid: "guest-00000003", name: "Cecil" }
  ];
  const allCards = ["duke", "duke", "duke", "assassin", "assassin", "assassin", "captain", "captain", "captain", "ambassador", "ambassador", "ambassador", "contessa", "contessa", "contessa"];
  const threeState = createOnlineState(roster, allCards.slice(6), [allCards.slice(0, 2), allCards.slice(2, 4), allCards.slice(4, 6)], roster[0].uid, "block-game-123");
  const pending = beginOnlineAction(threeState, {
    protocol: 1, gameId: threeState.gameId, actorUid: roster[0].uid,
    baseRevision: threeState.revision, action: "aid", targetUid: null, payload: null
  }, roster[0].uid);
  const blocked = beginOnlineBlock(pending, roster[1].uid, "duke");
  const result = resolveOnlineBlockChallenge(blocked, {
    [roster[0].uid]: ["duke", "captain"],
    [roster[1].uid]: ["assassin", "ambassador"],
    [roster[2].uid]: ["captain", "contessa"]
  }, allCards.slice(6), roster[0].uid, 0, () => 0.3);
  assert.equal(result.outcome, "block-failed");
  assert.equal(result.state.players[0].coins, 4);
  assert.equal(result.state.players[1].influenceCount, 1);
  assert.equal(result.state.pending, null);
  assert.equal(result.state.turnUid, roster[1].uid);
});

test("online foreign-aid block stands when the blocker proves the Duke claim", () => {
  const roster = [
    { uid: "host-10000001", name: "Anna" },
    { uid: "guest-10000002", name: "Bence" },
    { uid: "guest-10000003", name: "Cecil" }
  ];
  const allCards = ["duke", "duke", "duke", "assassin", "assassin", "assassin", "captain", "captain", "captain", "ambassador", "ambassador", "ambassador", "contessa", "contessa", "contessa"];
  const threeState = createOnlineState(roster, allCards.slice(6), [allCards.slice(0, 2), allCards.slice(2, 4), allCards.slice(4, 6)], roster[0].uid, "block-game-456");
  const pending = beginOnlineAction(threeState, {
    protocol: 1, gameId: threeState.gameId, actorUid: roster[0].uid,
    baseRevision: threeState.revision, action: "aid", targetUid: null, payload: null
  }, roster[0].uid);
  const blocked = beginOnlineBlock(pending, roster[1].uid, "duke");
  const result = resolveOnlineBlockChallenge(blocked, {
    [roster[0].uid]: ["captain", "ambassador"],
    [roster[1].uid]: ["duke", "assassin"],
    [roster[2].uid]: ["captain", "contessa"]
  }, allCards.slice(6), roster[0].uid, 0, () => 0.3);
  assert.equal(result.outcome, "block-upheld");
  assert.equal(result.state.players[0].influenceCount, 1);
  assert.equal(result.state.players[0].coins, 2);
  assert.equal(result.state.pending, null);
});


test("truthful online steal claim opens a target-only block window; a false block lets theft resolve", () => {
  const roster = [
    { uid: "host-steal-0001", name: "Anna" },
    { uid: "guest-steal-002", name: "Bence" },
    { uid: "guest-steal-003", name: "Cecil" }
  ];
  const allCards = ["duke", "duke", "duke", "assassin", "assassin", "assassin", "captain", "captain", "captain", "ambassador", "ambassador", "ambassador", "contessa", "contessa", "contessa"];
  const initial = createOnlineState(roster, allCards.slice(6), [allCards.slice(0, 2), allCards.slice(2, 4), allCards.slice(4, 6)], roster[0].uid, "steal-game-123");
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: roster[0].uid,
    baseRevision: initial.revision, action: "steal", targetUid: roster[1].uid, payload: null
  }, roster[0].uid);
  const handsByUid = {
    [roster[0].uid]: ["captain", "duke"],
    [roster[1].uid]: ["assassin", "contessa"],
    [roster[2].uid]: ["ambassador", "duke"]
  };
  const claimed = resolveOnlineClaimChallenge(pending, handsByUid, allCards.slice(6), roster[2].uid, 0, () => 0.3);
  assert.equal(claimed.state.pending.phase, "block-response");
  assert.equal(claimed.state.players[0].coins, 2);
  assert.equal(claimed.state.players[2].influenceCount, 1);
  assert.throws(() => beginOnlineBlock(claimed.state, roster[2].uid, "ambassador"));
  const blocked = beginOnlineBlock(claimed.state, roster[1].uid, "ambassador");
  const result = resolveOnlineBlockChallenge(blocked, claimed.handsByUid, claimed.deck, roster[0].uid, 0, () => 0.2);
  assert.equal(result.outcome, "block-failed");
  assert.equal(result.state.players[0].coins, 4);
  assert.equal(result.state.players[1].coins, 0);
  assert.equal(result.state.pending, null);
  assert.equal(result.state.turnUid, roster[1].uid);
});

test("unblocked online theft resolves after the block window; assassination advances to target loss", () => {
  const roster = [
    { uid: "host-action-0001", name: "Anna" },
    { uid: "guest-action-002", name: "Bence" },
    { uid: "guest-action-003", name: "Cecil" }
  ];
  const allCards = ["duke", "duke", "duke", "assassin", "assassin", "assassin", "captain", "captain", "captain", "ambassador", "ambassador", "ambassador", "contessa", "contessa", "contessa"];
  const initial = createOnlineState(roster, allCards.slice(6), [allCards.slice(0, 2), allCards.slice(2, 4), allCards.slice(4, 6)], roster[0].uid, "action-game-123");
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: roster[0].uid,
    baseRevision: initial.revision, action: "steal", targetUid: roster[1].uid, payload: null
  }, roster[0].uid);
  const challenged = resolveOnlineClaimChallenge(pending, {
    [roster[0].uid]: ["captain", "duke"],
    [roster[1].uid]: ["assassin", "ambassador"],
    [roster[2].uid]: ["contessa", "duke"]
  }, allCards.slice(6), roster[2].uid, 0, () => 0.3);
  const resolved = resolveOnlineUnblockedAction(challenged.state);
  assert.equal(resolved.players[0].coins, 4);
  assert.equal(resolved.players[1].coins, 0);
  assert.equal(resolved.pending, null);
});


test("unchallenged online role claims resolve normally and open required block windows", () => {
  const initial = state();
  const taxPending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "tax", targetUid: null, payload: null
  }, players[0].uid);
  const taxed = resolveOnlineUnchallengedAction(taxPending);
  assert.equal(taxed.players[0].coins, 5);
  assert.equal(taxed.pending, null);
  const stealPending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "steal", targetUid: players[1].uid, payload: null
  }, players[0].uid);
  const stealWindow = resolveOnlineUnchallengedAction(stealPending);
  assert.equal(stealWindow.pending.phase, "block-response");
  const assassinationBase = {
    ...initial,
    players: initial.players.map(player => player.uid === players[0].uid ? { ...player, coins: 3 } : player)
  };
  const assassinationPending = beginOnlineAction(assassinationBase, {
    protocol: 1, gameId: assassinationBase.gameId, actorUid: players[0].uid,
    baseRevision: assassinationBase.revision, action: "assassinate", targetUid: players[1].uid, payload: null
  }, players[0].uid);
  const assassinationWindow = resolveOnlineUnchallengedAction(assassinationPending);
  assert.equal(assassinationWindow.pending.phase, "block-response");
  const unblocked = resolveOnlineUnblockedAction(assassinationWindow);
  assert.equal(unblocked.pending.phase, "target-loss");
});


test("online exchange accepts a one-card draw when the remaining deck becomes empty", () => {
  const roster = [
    { uid: "host-exchange-01", name: "Anna" },
    { uid: "guest-exchange-2", name: "Bence" }
  ];
  const allCards = ["duke", "duke", "duke", "assassin", "assassin", "assassin", "captain", "captain", "captain", "ambassador", "ambassador", "ambassador", "contessa", "contessa", "contessa"];
  const initial = createOnlineState(roster, allCards.slice(4), [
    allCards.slice(0, 2), allCards.slice(2, 4)
  ], roster[0].uid, "exchange-edge-123");
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: roster[0].uid,
    baseRevision: initial.revision, action: "exchange", targetUid: null, payload: null
  }, roster[0].uid);
  const exchangeWindow = resolveOnlineUnchallengedAction(pending);
  const drawn = beginOnlineExchange(exchangeWindow, {
    [roster[0].uid]: allCards.slice(0, 2),
    [roster[1].uid]: allCards.slice(2, 4)
  }, ["duke"]);
  assert.equal(drawn.deck.length, 0);
  assert.equal(drawn.options.length, 3);
  const finalized = finalizeOnlineExchange(
    drawn.state,
    { [roster[0].uid]: allCards.slice(0, 2), [roster[1].uid]: allCards.slice(2, 4) },
    drawn.deck,
    drawn.options,
    [0, 1],
    () => 0
  );
  assert.equal(finalized.state.pending, null);
  assert.equal(finalized.handsByUid[roster[0].uid].filter(Boolean).length, 2);
});


test("false assassination block clears its resolved claim before target influence loss", () => {
  const roster = [
    { uid: "host-assassin-001", name: "Anna" },
    { uid: "guest-assassin-02", name: "Bence" },
    { uid: "guest-assassin-03", name: "Cecil" }
  ];
  const allCards = ["duke", "duke", "duke", "assassin", "assassin", "assassin", "captain", "captain", "captain", "ambassador", "ambassador", "ambassador", "contessa", "contessa", "contessa"];
  const initial = createOnlineState(
    roster.map((player, index) => index === 0 ? player : player),
    allCards.slice(6),
    [allCards.slice(0, 2), allCards.slice(2, 4), allCards.slice(4, 6)],
    roster[0].uid,
    "assassination-block-123"
  );
  initial.players[0].coins = 3;
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: roster[0].uid,
    baseRevision: initial.revision, action: "assassinate",
    targetUid: roster[1].uid, payload: null
  }, roster[0].uid);
  const handsByUid = {
    [roster[0].uid]: ["assassin", "duke"],
    [roster[1].uid]: ["ambassador", "captain"],
    [roster[2].uid]: ["duke", "contessa"]
  };
  const claimed = resolveOnlineClaimChallenge(
    pending, handsByUid, allCards.slice(6), roster[2].uid, 0, () => 0.3
  );
  const blocked = beginOnlineBlock(claimed.state, roster[1].uid, "contessa");
  const failed = resolveOnlineBlockChallenge(
    blocked, claimed.handsByUid, claimed.deck, roster[0].uid, 1, () => 0.3
  );
  assert.equal(failed.outcome, "block-failed");
  assert.equal(failed.state.pending.phase, "target-loss");
  assert.equal(failed.state.pending.blockerUid, null);
  assert.equal(failed.state.pending.blockClaim, null);
  assert.equal(validateOnlineState(failed.state), true);
  const finished = resolveOnlineTargetInfluenceLoss(
    failed.state, failed.handsByUid, roster[1].uid, 1
  );
  assert.equal(finished.state.players[1].influenceCount, 0);
  assert.equal(finished.state.players[1].eliminated, true);
  assert.equal(finished.state.pending, null);
});


test("online reaction order includes every eligible opponent and skips prior responders", () => {
  const roster = [
    { uid: "host-order-0001", name: "Anna" },
    { uid: "guest-order-002", name: "Bence" },
    { uid: "guest-order-003", name: "Cecil" },
    { uid: "guest-order-004", name: "Dora" }
  ];
  const cards = ["duke", "duke", "duke", "assassin", "assassin", "assassin", "captain", "captain", "captain", "ambassador", "ambassador", "ambassador", "contessa", "contessa", "contessa"];
  const initial = createOnlineState(roster, cards.slice(8), [cards.slice(0, 2), cards.slice(2, 4), cards.slice(4, 6), cards.slice(6, 8)], roster[0].uid, "reaction-order-123");
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: roster[0].uid,
    baseRevision: initial.revision, action: "tax", targetUid: null, payload: null
  }, roster[0].uid);
  assert.deepEqual(onlineResponseOrder(pending), [roster[1].uid, roster[2].uid, roster[3].uid]);
  assert.deepEqual(onlineResponseOrder(pending, [roster[2].uid]), [roster[1].uid, roster[3].uid]);
  assert.throws(() => onlineResponseOrder(pending, [roster[0].uid]));
});

test("unchallenged online block window closes the action and advances the turn", () => {
  const initial = state();
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "aid", targetUid: null, payload: null
  }, players[0].uid);
  const blocked = beginOnlineBlock(pending, players[1].uid, "duke");
  const resolved = resolveOnlineUnchallengedBlock(blocked);
  assert.equal(resolved.pending, null);
  assert.equal(resolved.turnUid, players[1].uid);
  assert.equal(resolved.turnNumber, 2);
  assert.equal(resolved.players[0].coins, 2);
});


test("online block response order restricts theft and assassination to the target", () => {
  const roster = [
    { uid: "host-target-0001", name: "Anna" },
    { uid: "guest-target-002", name: "Bence" },
    { uid: "guest-target-003", name: "Cecil" }
  ];
  const cards = ["duke", "duke", "duke", "assassin", "assassin", "assassin", "captain", "captain", "captain", "ambassador", "ambassador", "ambassador", "contessa", "contessa", "contessa"];
  const initial = createOnlineState(roster, cards.slice(6), [cards.slice(0, 2), cards.slice(2, 4), cards.slice(4, 6)], roster[0].uid, "target-response-123");
  const pending = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: roster[0].uid,
    baseRevision: initial.revision, action: "steal", targetUid: roster[1].uid, payload: null
  }, roster[0].uid);
  const blockWindow = resolveOnlineUnchallengedAction(pending);
  assert.deepEqual(onlineResponseOrder(blockWindow), [roster[1].uid]);
  assert.deepEqual(onlineResponseOrder(blockWindow, [roster[1].uid]), []);
});
test("reaction intents enforce phase, actor eligibility and narrow payloads", async () => {
  const { validateOnlineReactionIntent, beginOnlineAction, beginOnlineBlock } = await import("./online-engine.mjs");
  const initial = state();
  const action = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "aid", targetUid: null, payload: null
  }, players[0].uid);
  const base = { protocol: 1, gameId: action.gameId, actorUid: players[1].uid, baseRevision: action.revision };
  assert.equal(validateOnlineReactionIntent({ ...base, kind: "block", role: "duke" }, action, players[1].uid), true);
  assert.equal(validateOnlineReactionIntent({ ...base, kind: "pass" }, action, players[1].uid), true);
  assert.throws(() => validateOnlineReactionIntent({ ...base, kind: "block", role: "contessa" }, action, players[1].uid));
  assert.throws(() => validateOnlineReactionIntent({ ...base, kind: "block", role: "duke", coins: 999 }, action, players[1].uid));
  assert.throws(() => validateOnlineReactionIntent({ ...base, kind: "pass", coins: 999 }, action, players[1].uid));
  assert.throws(() => validateOnlineReactionIntent({ ...base, kind: "pass", baseRevision: action.revision - 1 }, action, players[1].uid));
});

test("targeted block response is restricted to the target player", async () => {
  const { validateOnlineReactionIntent, beginOnlineAction, resolveOnlineUnchallengedAction } = await import("./online-engine.mjs");
  const initial = state();
  const started = beginOnlineAction(initial, {
    protocol: 1, gameId: initial.gameId, actorUid: players[0].uid,
    baseRevision: initial.revision, action: "steal", targetUid: players[1].uid, payload: null
  }, players[0].uid);
  const action = resolveOnlineUnchallengedAction(started);
  const base = { protocol: 1, gameId: action.gameId, actorUid: players[1].uid, baseRevision: action.revision };
  assert.equal(validateOnlineReactionIntent({ ...base, kind: "block", role: "captain" }, action, players[1].uid), true);
  assert.throws(() => validateOnlineReactionIntent({ ...base, kind: "block", role: "duke" }, action, players[1].uid));
});

test("assassination claim challenge that eliminates its target closes the action cleanly", () => {
  const roster = [
    { uid: "elim-actor-0001", name: "Anna" },
    { uid: "elim-target-002", name: "Bence" },
    { uid: "elim-third-003", name: "Cecil" }
  ];
  const cards = ["assassin","duke","captain","ambassador","contessa","duke","captain","assassin","ambassador","contessa","duke","captain","assassin","ambassador","contessa"];
  const initial = createOnlineState(roster, cards.slice(6), [cards.slice(0,2), cards.slice(2,4), cards.slice(4,6)], roster[0].uid, "elim-claim-game");
  initial.players[0].coins = 3;
  const oneCard = loseOnlineInfluence(initial, {
    [roster[0].uid]: cards.slice(0,2),
    [roster[1].uid]: cards.slice(2,4),
    [roster[2].uid]: cards.slice(4,6)
  }, roster[1].uid, 0);
  const started = beginOnlineAction(oneCard.state, {
    protocol: 1, gameId: oneCard.state.gameId, actorUid: roster[0].uid,
    baseRevision: oneCard.state.revision, action: "assassinate",
    targetUid: roster[1].uid, payload: null
  }, roster[0].uid);
  const result = resolveOnlineClaimChallenge(started, oneCard.handsByUid, cards.slice(6), roster[1].uid, 1, () => 0.2);
  assert.equal(result.state.players[1].eliminated, true);
  assert.equal(result.state.pending, null);
  assert.equal(result.state.turnUid, roster[2].uid);
});

test("false assassination block that eliminates its blocker does not request another target loss", () => {
  const roster = [
    { uid: "block-actor-0001", name: "Anna" },
    { uid: "block-target-002", name: "Bence" },
    { uid: "block-third-003", name: "Cecil" }
  ];
  const cards = ["assassin","duke","captain","ambassador","contessa","duke","captain","assassin","ambassador","contessa","duke","captain","assassin","ambassador","contessa"];
  const initial = createOnlineState(roster, cards.slice(6), [cards.slice(0,2), cards.slice(2,4), cards.slice(4,6)], roster[0].uid, "elim-block-game");
  initial.players[0].coins = 3;
  const handsByUid = {
    [roster[0].uid]: cards.slice(0,2),
    [roster[1].uid]: cards.slice(2,4),
    [roster[2].uid]: cards.slice(4,6)
  };
  const oneCard = loseOnlineInfluence(initial, handsByUid, roster[1].uid, 0);
  const started = beginOnlineAction(oneCard.state, {
    protocol: 1, gameId: oneCard.state.gameId, actorUid: roster[0].uid,
    baseRevision: oneCard.state.revision, action: "assassinate",
    targetUid: roster[1].uid, payload: null
  }, roster[0].uid);
  const response = resolveOnlineUnchallengedAction(started);
  const blocked = beginOnlineBlock(response, roster[1].uid, "contessa");
  const result = resolveOnlineBlockChallenge(blocked, oneCard.handsByUid, cards.slice(6), roster[2].uid, 1, () => 0.2);
  assert.equal(result.state.players[1].eliminated, true);
  assert.equal(result.state.pending, null);
  assert.equal(result.state.turnUid, roster[2].uid);
});
