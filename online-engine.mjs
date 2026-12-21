import { ROLE_IDS, validPlayerNames, legalAction, actionCost, replaceInfluence, exchangeCards, finalizeExchange, actionGain, stolenCoins, canBlock } from "./game-core.mjs";

export const ONLINE_PROTOCOL_VERSION = 1;
export const ONLINE_MAX_PLAYERS = 6;
export const ONLINE_MIN_PLAYERS = 2;


const ACTION_CLAIMS = Object.freeze({
  tax: "duke",
  steal: "captain",
  exchange: "ambassador",
  assassinate: "assassin"
});
const ACTION_COSTS = Object.freeze({ assassinate: 3, coup: 7 });

/**
 * Start one online action as a public, revisioned response window.
 * This deliberately does not resolve claims, blocks or influence loss yet;
 * those require a subsequent reaction protocol and private-hand verification.
 */
export function beginOnlineAction(state, intent, actorUid) {
  validateOnlineIntent(intent, state, actorUid);
  const next = structuredClone(state);
  const actor = next.players.find(player => player.uid === actorUid);
  const cost = ACTION_COSTS[intent.action] || 0;
  assert(actor.coins >= cost, "Nincs elég érme ehhez az akcióhoz.");
  if (cost) actor.coins -= cost;
  next.pending = {
    actionId: `${state.gameId}:${state.revision + 1}:${actorUid}`,
    action: intent.action,
    actorUid,
    targetUid: intent.targetUid,
    claim: ACTION_CLAIMS[intent.action] || null,
    phase: intent.action === "income" ? "resolve" : "responses",
    revision: state.revision + 1
  };
  next.revision += 1;
  validateOnlineState(next);
  return next;
}


/** Advance to the next living seat and close the current response window. */
function advanceOnlineTurn(next, actorUid) {
  const actor = next.players.find(player => player.uid === actorUid);
  let nextPlayer = null;
  for (let offset = 1; offset <= next.players.length; offset++) {
    const candidate = next.players[(actor.seat + offset) % next.players.length];
    if (!candidate.eliminated) { nextPlayer = candidate; break; }
  }
  if (!nextPlayer) {
    next.status = "finished";
    next.turnUid = null;
    next.winnerUid = actorUid;
  } else {
    next.turnUid = nextPlayer.uid;
    next.turnNumber += 1;
  }
  next.pending = null;
  next.revision += 1;
}

/**
 * Resolve a challenge to an action claim using host-held private hands and deck.
 * The challenger supplies only their own face-down card index; no role value
 * is accepted from a client. Return public state, private hands and deck
 * together so the host can persist them atomically.
 */

/** Open a legal block claim against foreign aid, theft or assassination. */
export function beginOnlineBlock(state, blockerUid, role) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(state.pending) &&
    ((state.pending.phase === "responses" && state.pending.action === "aid" && state.pending.claim === null) ||
      (state.pending.phase === "block-response" && ["steal", "assassinate"].includes(state.pending.action) && state.pending.claim === ACTION_CLAIMS[state.pending.action] && blockerUid === state.pending.targetUid)) &&
    isUid(blockerUid) && blockerUid !== state.pending.actorUid &&
    state.players.some(player => player.uid === blockerUid && !player.eliminated),
  "Most nem indítható blokkolás.");
  const pending = state.pending;
  assert(canBlock(pending.action, role, blockerUid === pending.targetUid),
    "Ez a játékos ezzel a szereppel nem blokkolhatja az akciót.");
  const next = structuredClone(state);
  next.pending = { ...pending, blockerUid, blockClaim: role, phase: "block-challenge" };
  next.revision += 1;
  next.pending.revision = next.revision;
  validateOnlineState(next);
  return next;
}

/** Resolve a challenge against a block using the host's private hands. */
export function resolveOnlineBlockChallenge(state, handsByUid, deck, challengerUid, cardIndex, random = Math.random) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(state.pending) &&
    state.pending.phase === "block-challenge" && isUid(state.pending.blockerUid),
  "Nincs megkérdőjelezhető blokkolás.");
  assert(Array.isArray(deck) && deck.every(role => ROLE_IDS.includes(role)), "Érvénytelen online pakli.");
  const pending = state.pending;
  assert(challengerUid !== pending.blockerUid &&
    state.players.some(player => player.uid === challengerUid && !player.eliminated),
  "A blokkolást kihívó játékos nem megfelelő.");
  const hand = handsByUid?.[challengerUid];
  const challenger = state.players.find(player => player.uid === challengerUid);
  const blockerHand = handsByUid?.[pending.blockerUid];
  const blocker = state.players.find(player => player.uid === pending.blockerUid);
  assert(Array.isArray(hand) && hand.length === 2 && hand.filter(Boolean).length === challenger.influenceCount &&
    Number.isInteger(cardIndex) && cardIndex >= 0 && cardIndex < 2 && hand[cardIndex] !== null,
  "A kihívó privát lapja érvénytelen.");
  assert(Array.isArray(blockerHand) && blockerHand.length === 2 &&
    blockerHand.filter(Boolean).length === blocker.influenceCount,
  "A blokkoló privát keze érvénytelen.");
  let nextHands = structuredClone(handsByUid);
  let nextDeck = [...deck];
  const blockerIndex = blockerHand.findIndex(role => role === pending.blockClaim);
  if (blockerIndex >= 0) {
    const replaced = replaceInfluence(nextDeck, blockerHand, blockerIndex, random);
    nextDeck = replaced.deck;
    nextHands[pending.blockerUid] = replaced.influence;
    const lost = loseOnlineInfluence(state, nextHands, challengerUid, cardIndex);
    nextHands = lost.handsByUid;
    if (lost.state.status === "finished") return { state: lost.state, handsByUid: nextHands, deck: nextDeck, outcome: "block-upheld" };
    const next = structuredClone(lost.state);
    advanceOnlineTurn(next, pending.actorUid);
    validateOnlineState(next);
    return { state: next, handsByUid: nextHands, deck: nextDeck, outcome: "block-upheld" };
  }
  const lost = loseOnlineInfluence(state, nextHands, pending.blockerUid,
    blockerHand.findIndex(role => role !== null));
  nextHands = lost.handsByUid;
  if (lost.state.status === "finished") return { state: lost.state, handsByUid: nextHands, deck: nextDeck, outcome: "block-failed" };
  const next = structuredClone(lost.state);
  const actor = next.players.find(player => player.uid === pending.actorUid);
  if (pending.action === "aid") {
    actor.coins += 2;
    advanceOnlineTurn(next, pending.actorUid);
  } else if (pending.action === "steal") {
    const target = next.players.find(player => player.uid === pending.targetUid);
    const amount = stolenCoins(target.coins, 2);
    target.coins -= amount;
    actor.coins += amount;
    advanceOnlineTurn(next, pending.actorUid);
  } else {
    const target = next.players.find(player => player.uid === pending.targetUid);
    if (!target || target.eliminated) {
      advanceOnlineTurn(next, pending.actorUid);
    } else {
      next.pending = { ...next.pending, blockerUid: null, blockClaim: null, phase: "target-loss" };
      next.revision += 1;
      next.pending.revision = next.revision;
    }
  }
  validateOnlineState(next);
  return { state: next, handsByUid: nextHands, deck: nextDeck, outcome: "block-failed" };
}

export function resolveOnlineClaimChallenge(state, handsByUid, deck, challengerUid, cardIndex, random = Math.random) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(state.pending) &&
    state.pending.phase === "responses" && state.pending.claim !== null,
  "Jelenleg nincs megkérdőjelezhető szerepállítás.");
  assert(Array.isArray(deck) && deck.every(role => ROLE_IDS.includes(role)),
    "Érvénytelen online pakli.");
  const pending = state.pending;
  assert(challengerUid !== pending.actorUid &&
    state.players.some(player => player.uid === challengerUid && !player.eliminated),
  "A kihívónak másik, még játékban lévő játékosnak kell lennie.");
  const challengerHand = handsByUid?.[challengerUid];
  assert(Array.isArray(challengerHand) && challengerHand.length === 2 &&
    challengerHand.filter(Boolean).length === state.players.find(player => player.uid === challengerUid).influenceCount &&
    Number.isInteger(cardIndex) && cardIndex >= 0 && cardIndex < 2 && challengerHand[cardIndex] !== null,
  "A kihívó befolyáslapja érvénytelen.");
  const claimantHand = handsByUid?.[pending.actorUid];
  assert(Array.isArray(claimantHand) && claimantHand.length === 2 &&
    claimantHand.filter(Boolean).length === state.players.find(player => player.uid === pending.actorUid).influenceCount,
  "Az állító privát keze érvénytelen.");
  const next = structuredClone(state);
  let nextHands = structuredClone(handsByUid);
  let nextDeck = [...deck];
  const claimantIndex = claimantHand.findIndex(role => role === pending.claim);
  if (claimantIndex >= 0) {
    const replacement = replaceInfluence(nextDeck, claimantHand, claimantIndex, random);
    nextDeck = replacement.deck;
    nextHands[pending.actorUid] = replacement.influence;
    const lost = loseOnlineInfluence(next, nextHands, challengerUid, cardIndex);
    nextHands = lost.handsByUid;
    const updated = lost.state;
    if (updated.status === "finished") return { state: updated, handsByUid: nextHands, deck: nextDeck, outcome: "challenger-loses" };
    const actor = updated.players.find(player => player.uid === pending.actorUid);
    if (pending.action === "tax") actor.coins += 3;
    else if (pending.action === "steal" || pending.action === "assassinate") {
      const target = updated.players.find(player => player.uid === pending.targetUid);
      assert(target, "A célpont nem található.");
      if (target.eliminated) {
        advanceOnlineTurn(updated, pending.actorUid);
        validateOnlineState(updated);
        return { state: updated, handsByUid: nextHands, deck: nextDeck, outcome: "claim-upheld" };
      }
      updated.pending = { ...updated.pending, phase: "block-response" };
      updated.revision += 1;
      updated.pending.revision = updated.revision;
      validateOnlineState(updated);
      return { state: updated, handsByUid: nextHands, deck: nextDeck, outcome: "claim-upheld" };
    } else if (pending.action === "exchange") {
      updated.pending = { ...updated.pending, phase: "exchange" };
      updated.revision += 1;
      updated.pending.revision = updated.revision;
      validateOnlineState(updated);
      return { state: updated, handsByUid: nextHands, deck: nextDeck, outcome: "claim-upheld" };
    } else if (pending.action === "assassinate" || pending.action === "coup") {
      const target = updated.players.find(player => player.uid === pending.targetUid);
      assert(target && !target.eliminated, "A célpont már kiesett.");
      updated.pending = { ...updated.pending, phase: "target-loss" };
      updated.revision += 1;
      updated.pending.revision = updated.revision;
      validateOnlineState(updated);
      return { state: updated, handsByUid: nextHands, deck: nextDeck, outcome: "claim-upheld" };
    }
    advanceOnlineTurn(updated, pending.actorUid);
    validateOnlineState(updated);
    return { state: updated, handsByUid: nextHands, deck: nextDeck, outcome: "claim-upheld" };
  }
  const lost = loseOnlineInfluence(next, nextHands, pending.actorUid,
    claimantHand.findIndex(role => role !== null));
  nextHands = lost.handsByUid;
  const updated = lost.state;
  if (updated.status === "finished") return { state: updated, handsByUid: nextHands, deck: nextDeck, outcome: "claim-failed" };
  advanceOnlineTurn(updated, pending.actorUid);
  validateOnlineState(updated);
  return { state: updated, handsByUid: nextHands, deck: nextDeck, outcome: "claim-failed" };
}


/**
 * Resolve an action after its response window closes without a challenge or
 * block. Exchange is deliberately left to a separate private selection step.
 */
export function resolveOnlineUnchallengedAction(state) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(state.pending) &&
    state.pending.phase === "responses", "Nincs lezárható online válaszablak.");
  const pending = state.pending;
  const next = structuredClone(state);
  const actor = next.players.find(player => player.uid === pending.actorUid);
  if (pending.action === "aid") actor.coins += 2;
  else if (pending.action === "tax") actor.coins += 3;
  else if (pending.action === "steal" || pending.action === "assassinate") {
    next.pending = { ...pending, phase: "block-response" };
    next.revision += 1;
    next.pending.revision = next.revision;
    validateOnlineState(next);
    return next;
  } else if (pending.action === "exchange") {
    next.pending = { ...pending, phase: "exchange" };
    next.revision += 1;
    next.pending.revision = next.revision;
    validateOnlineState(next);
    return next;
  } else if (pending.action === "coup") {
    next.pending = { ...pending, phase: "target-loss" };
    next.revision += 1;
    next.pending.revision = next.revision;
    validateOnlineState(next);
    return next;
  } else {
    throw new TypeError("Ehhez az akcióhoz külön szerepállítási vagy célpontreakció szükséges.");
  }
  advanceOnlineTurn(next, pending.actorUid);
  validateOnlineState(next);
  return next;
}


/** Resolve a steal or assassination after its block-response window closes. */
export function resolveOnlineUnblockedAction(state) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(state.pending) &&
    state.pending.phase === "block-response" &&
    ["steal", "assassinate"].includes(state.pending.action),
  "Nincs lezárható blokkolási válaszablak.");
  const next = structuredClone(state);
  const pending = next.pending;
  if (pending.action === "steal") {
    const actor = next.players.find(player => player.uid === pending.actorUid);
    const target = next.players.find(player => player.uid === pending.targetUid);
    assert(target && !target.eliminated, "A lopás célpontja már kiesett.");
    const amount = stolenCoins(target.coins, 2);
    target.coins -= amount;
    actor.coins += amount;
    advanceOnlineTurn(next, pending.actorUid);
  } else {
    next.pending = { ...pending, phase: "target-loss" };
    next.revision += 1;
    next.pending.revision = next.revision;
  }
  validateOnlineState(next);
  return next;
}

/** Draw the private Ambassador exchange options for the acting player. */
export function beginOnlineExchange(state, handsByUid, deck) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(state.pending) &&
    state.pending.action === "exchange" && state.pending.phase === "exchange",
  "Nincs folyamatban csere.");
  const uid = state.pending.actorUid;
  const hand = handsByUid?.[uid];
  const player = state.players.find(item => item.uid === uid);
  assert(Array.isArray(hand) && hand.length === 2 &&
    hand.filter(Boolean).length === player.influenceCount &&
    Array.isArray(deck) && deck.every(role => ROLE_IDS.includes(role)),
  "A csere privát adatai érvénytelenek.");
  const nextDeck = [...deck];
  const drawn = exchangeCards(nextDeck, hand);
  const next = structuredClone(state);
  next.deckCount = nextDeck.length;
  next.pending = { ...next.pending, phase: "exchange-select" };
  next.revision += 1;
  next.pending.revision = next.revision;
  validateOnlineState(next);
  return { state: next, deck: nextDeck, options: drawn.options, keepCount: drawn.keepCount, actorUid: uid };
}

/** Commit the acting player's private Ambassador selection and finish the turn. */
export function finalizeOnlineExchange(state, handsByUid, deck, options, selectedIndexes, random = Math.random) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(state.pending) &&
    state.pending.action === "exchange" && state.pending.phase === "exchange-select",
  "Nincs lezárható csere.");
  const uid = state.pending.actorUid;
  const player = state.players.find(item => item.uid === uid);
  const hand = handsByUid?.[uid];
  assert(Array.isArray(hand) && hand.length === 2 &&
    hand.filter(Boolean).length === player.influenceCount &&
    Array.isArray(deck) && deck.every(role => ROLE_IDS.includes(role)) &&
    Array.isArray(options) &&
    options.length >= hand.filter(Boolean).length &&
    options.length <= hand.filter(Boolean).length + 2,
  "A csereválasztás privát adatai érvénytelenek.");
  const result = finalizeExchange([...deck], options, selectedIndexes, player.influenceCount, random);
  const nextHands = structuredClone(handsByUid);
  nextHands[uid] = [...result.influence, ...Array(2 - result.influence.length).fill(null)];
  const next = structuredClone(state);
  next.deckCount = result.deck.length;
  advanceOnlineTurn(next, uid);
  validateOnlineState(next);
  return { state: next, handsByUid: nextHands, deck: result.deck };
}

/** Complete a pending assassination or coup after the target selects a card. */
export function resolveOnlineTargetInfluenceLoss(state, handsByUid, targetUid, cardIndex) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(state.pending) &&
    state.pending.phase === "target-loss" && state.pending.targetUid === targetUid,
  "Ez a játékos jelenleg nem választhat befolyáslapot.");
  const actorUid = state.pending.actorUid;
  const lost = loseOnlineInfluence(state, handsByUid, targetUid, cardIndex);
  if (lost.state.status === "finished") return lost;
  const next = structuredClone(lost.state);
  advanceOnlineTurn(next, actorUid);
  validateOnlineState(next);
  return { state: next, handsByUid: lost.handsByUid };
}

/** Complete only actions that have no claim, block or target-loss response. */
export function resolveUncontestedOnlineAction(state) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(state.pending) &&
    state.pending.phase === "resolve" && state.pending.action === "income",
  "A függőben lévő akció nem oldható fel automatikusan.");
  const next = structuredClone(state);
  const actor = next.players.find(player => player.uid === next.pending.actorUid);
  actor.coins += 1;
  next.pending = null;
  next.turnNumber += 1;
  next.revision += 1;
  const index = actor.seat;
  let nextPlayer = null;
  for (let offset = 1; offset <= next.players.length; offset++) {
    const candidate = next.players[(index + offset) % next.players.length];
    if (!candidate.eliminated) { nextPlayer = candidate; break; }
  }
  assert(nextPlayer, "Nincs következő aktív játékos.");
  next.turnUid = nextPlayer.uid;
  validateOnlineState(next);
  return next;
}

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isUid = value => typeof value === "string" && value.length >= 1 && value.length <= 128;
const isName = value => typeof value === "string" && value.trim() === value && value.length >= 1 && value.length <= 20;

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

/**
 * Build a canonical initial multiplayer state from the ordered lobby roster.
 * Private hands are kept in a separate map and must never be written to the
 * public room document.
 */
export function createOnlineState(players, deck, hands, hostUid, gameId) {
  assert(Array.isArray(players) && players.length >= ONLINE_MIN_PLAYERS && players.length <= ONLINE_MAX_PLAYERS,
    "Az online játékhoz 2–6 játékos szükséges.");
  assert(players.every(player => isRecord(player) && isUid(player.uid) && isName(player.name)),
    "Érvénytelen online játékoslista.");
  assert(new Set(players.map(player => player.uid)).size === players.length &&
    validPlayerNames(players.map(player => player.name)),
  "Az online játékosazonosítóknak és neveknek egyedinek kell lenniük.");
  assert(players.some(player => player.uid === hostUid), "A házigazdának a játékoslistában kell lennie.");
  assert(Array.isArray(deck) && deck.every(role => ROLE_IDS.includes(role)), "Érvénytelen online pakli.");
  assert(Array.isArray(hands) && hands.length === players.length &&
    hands.every(hand => Array.isArray(hand) && hand.length === 2 && hand.every(role => ROLE_IDS.includes(role))),
  "Minden játékosnak pontosan két érvényes befolyáslapot kell kapnia.");
  assert(typeof gameId === "string" && gameId.length >= 8 && gameId.length <= 128,
    "Érvénytelen online játékazonosító.");

  const remaining = [...deck, ...hands.flat()];
  assert(remaining.length === 15 && ROLE_IDS.every(role => remaining.filter(card => card === role).length === 3),
    "A kiosztott lapok és a pakli nem alkotnak teljes, szabályos Coup-paklit.");

  return {
    protocol: ONLINE_PROTOCOL_VERSION,
    gameId,
    hostUid,
    status: "playing",
    turnUid: players[0].uid,
    turnNumber: 1,
    revision: 1,
    players: players.map((player, index) => ({
      uid: player.uid,
      name: player.name,
      coins: 2,
      influenceCount: 2,
      eliminated: false,
      seat: index
    })),
    deckCount: deck.length,
    pending: null,
    winnerUid: null,
    updatedAt: null
  };
}


/**
 * Apply one influence loss without exposing any private card to the public
 * state. The caller must be the trusted host-side reducer and persist both
 * returned documents atomically.
 */
export function loseOnlineInfluence(state, handsByUid, uid, cardIndex) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(handsByUid) && isUid(uid),
    "Érvénytelen online befolyásvesztési kérés.");
  const player = state.players.find(item => item.uid === uid);
  assert(player && !player.eliminated, "A játékos már kiesett vagy nem létezik.");
  const hand = handsByUid[uid];
  assert(Array.isArray(hand) && hand.length === 2 &&
    hand.every(card => card === null || ROLE_IDS.includes(card)) &&
    hand.filter(Boolean).length === player.influenceCount,
  "A privát kéz és a nyilvános befolyásszám nincs szinkronban.");
  assert(Number.isInteger(cardIndex) && cardIndex >= 0 && cardIndex < hand.length &&
    hand[cardIndex] !== null, "A kiválasztott befolyáslap már nem aktív.");
  const nextHands = structuredClone(handsByUid);
  nextHands[uid][cardIndex] = null;
  const next = structuredClone(state);
  const nextPlayer = next.players.find(item => item.uid === uid);
  nextPlayer.influenceCount -= 1;
  nextPlayer.eliminated = nextPlayer.influenceCount === 0;
  const survivors = next.players.filter(item => !item.eliminated);
  if (survivors.length === 1) {
    next.status = "finished";
    next.turnUid = null;
    next.winnerUid = survivors[0].uid;
    next.pending = null;
  }
  next.revision += 1;
  if (next.pending) next.pending.revision = next.revision;
  // During a challenge resolution, the target may be eliminated by the
  // challenge loss itself. The caller immediately closes that action window.
  const resolvingEliminatedTarget = Boolean(next.pending && next.pending.targetUid === uid && nextPlayer.eliminated);
  if (!resolvingEliminatedTarget) validateOnlineState(next);
  return { state: next, handsByUid: nextHands };
}

/** Return only public information; never include hands or deck contents. */
export function publicOnlineState(state) {
  validateOnlineState(state);
  return structuredClone(state);
}

/** Return the requesting player's own cards only. */
export function privateOnlineHand(handsByUid, uid) {
  assert(isRecord(handsByUid) && isUid(uid), "Érvénytelen privátlap-lekérés.");
  const hand = handsByUid[uid];
  assert(Array.isArray(hand) && hand.every(card => ROLE_IDS.includes(card) || card === null),
    "A játékos privát befolyáslapjai érvénytelenek.");
  return [...hand];
}

/** Strictly validate the public multiplayer document before it is rendered. */
export function validateOnlineState(state) {
  assert(isRecord(state) && state.protocol === ONLINE_PROTOCOL_VERSION,
    "Nem támogatott online játékprotokoll.");
  assert(Object.keys(state).every(key => ["protocol", "gameId", "hostUid", "status", "turnUid", "turnNumber", "revision", "players", "deckCount", "pending", "winnerUid", "updatedAt"].includes(key)),
    "A nyilvános játékállapot nem tartalmazhat privát vagy ismeretlen mezőket.");
  assert(typeof state.gameId === "string" && state.gameId.length >= 8 &&
    isUid(state.hostUid) && ["playing", "finished"].includes(state.status),
  "Érvénytelen online játékállapot.");
  assert(Array.isArray(state.players) && state.players.length >= ONLINE_MIN_PLAYERS &&
    state.players.length <= ONLINE_MAX_PLAYERS, "Érvénytelen online játékoslista.");
  const uids = state.players.map(player => player?.uid);
  assert(new Set(uids).size === uids.length && uids.every(isUid),
    "Az online játékosazonosítók nem egyediek.");
  assert(state.players.every(player => isRecord(player) && isName(player.name) &&
    Number.isSafeInteger(player.coins) && player.coins >= 0 &&
    Number.isInteger(player.influenceCount) && player.influenceCount >= 0 &&
    player.influenceCount <= 2 && typeof player.eliminated === "boolean" &&
    Number.isInteger(player.seat) && player.seat >= 0 && player.seat < state.players.length &&
    player.eliminated === (player.influenceCount === 0)),
  "Érvénytelen nyilvános játékosállapot.");
  assert(state.players.every((player, index) => state.players.some(other => other.seat === index)) &&
    validPlayerNames(state.players.map(player => player.name)) &&
    state.players.every(player => Object.keys(player).every(key => ["uid", "name", "coins", "influenceCount", "eliminated", "seat"].includes(key))),
    "Az online ülésrend, játékosnév vagy nyilvános játékosadat érvénytelen.");
  assert(state.players.some(player => player.uid === state.hostUid), "A házigazda hiányzik a játékból.");
  assert(Number.isSafeInteger(state.revision) && state.revision >= 1 &&
    Number.isSafeInteger(state.turnNumber) && state.turnNumber >= 1 &&
    Number.isInteger(state.deckCount) && state.deckCount >= 0 && state.deckCount <= 11,
  "Érvénytelen online kör- vagy pakliállapot.");
  assert(state.status === "finished"
    ? state.winnerUid !== null && state.players.filter(player => !player.eliminated).length === 1 && state.players.some(player => player.uid === state.winnerUid && !player.eliminated)
    : state.winnerUid === null && state.players.filter(player => !player.eliminated).length >= 2 && state.players.some(player => player.uid === state.turnUid && !player.eliminated),
  "Ellentmondásos online játéklezárás vagy körjelölés.");
  assert(state.pending === null || (isRecord(state.pending) &&
    Object.keys(state.pending).every(key => ["actionId", "action", "actorUid", "targetUid", "claim", "blockerUid", "blockClaim", "phase", "revision"].includes(key)) &&
    typeof state.pending.actionId === "string" &&
    ["income", "aid", "tax", "steal", "exchange", "assassinate", "coup"].includes(state.pending.action) &&
    isUid(state.pending.actorUid) &&
    (state.pending.targetUid === null || isUid(state.pending.targetUid)) &&
    (state.pending.claim === null || ROLE_IDS.includes(state.pending.claim)) &&
    (state.pending.blockerUid === undefined || state.pending.blockerUid === null || isUid(state.pending.blockerUid)) &&
    (state.pending.blockClaim === undefined || state.pending.blockClaim === null || ROLE_IDS.includes(state.pending.blockClaim)) &&
    ["resolve", "responses", "block-response", "block-challenge", "exchange", "exchange-select", "target-loss"].includes(state.pending.phase) &&
    Number.isSafeInteger(state.pending.revision) && state.pending.revision === state.revision &&
    state.pending.actorUid === state.turnUid && state.players.some(player => player.uid === state.pending.actorUid && !player.eliminated)),
    "Érvénytelen függőben lévő online akció.");
  if (state.pending) {
    const pending = state.pending;
    const expectedClaim = ACTION_CLAIMS[pending.action] || null;
    const needsTarget = ["steal", "assassinate", "coup"].includes(pending.action);
    const target = pending.targetUid === null ? null : state.players.find(player => player.uid === pending.targetUid);
    assert(pending.claim === expectedClaim,
      "A függőben lévő akció szerepállítása nem egyezik az akció szabályával.");
    assert(needsTarget
      ? Boolean(target && (pending.phase === "target-loss" || !target.eliminated) && target.uid !== pending.actorUid)
      : pending.targetUid === null,
    "A függőben lévő akció célpontja nem szabályos.");
    const phaseAllowed = {
      income: ["resolve"],
      aid: ["responses", "block-challenge"],
      tax: ["responses"],
      steal: ["responses", "block-response", "block-challenge"],
      exchange: ["responses", "exchange", "exchange-select"],
      assassinate: ["responses", "block-response", "block-challenge", "target-loss"],
      coup: ["responses", "target-loss"]
    };
    assert(phaseAllowed[pending.action].includes(pending.phase),
      "A függőben lévő akció fázisa nem egyezik az akció szabályával.");
    if (pending.phase === "block-challenge") {
      const blocker = state.players.find(player => player.uid === pending.blockerUid);
      assert(Boolean(blocker && !blocker.eliminated && blocker.uid !== pending.actorUid) &&
        ROLE_IDS.includes(pending.blockClaim) &&
        canBlock(pending.action, pending.blockClaim, blocker.uid === pending.targetUid),
      "A blokkolási kihívás szereplője vagy állított szerepe érvénytelen.");
    } else {
      assert(pending.blockerUid == null && pending.blockClaim == null,
        "Blokkolási adatok csak aktív blokkolási kihívásban szerepelhetnek.");
    }
    if (pending.phase === "target-loss") {
      assert(target && ["assassinate", "coup"].includes(pending.action),
      "A célpont befolyásvesztési fázisa érvénytelen.");
    }
  }
  return true;
}

/**
 * Validate an action intent at the protocol boundary. The host still needs to
 * resolve challenges/blocks and apply the resulting state transition.
 */
export function validateOnlineIntent(intent, state, actorUid) {
  validateOnlineState(state);
  assert(isRecord(intent) && intent.protocol === ONLINE_PROTOCOL_VERSION &&
    intent.gameId === state.gameId && isUid(actorUid) && intent.actorUid === actorUid,
  "Az online akcióazonosító vagy játékosazonosító érvénytelen.");
  assert(state.status === "playing" && state.turnUid === actorUid && state.pending === null,
    "Most nem ez a játékos következik, vagy már folyamatban van egy akció.");
  assert(Number.isSafeInteger(intent.baseRevision) && intent.baseRevision === state.revision,
    "Elavult játékállapot. Frissítsd a játékot, mielőtt újra próbálkozol.");
  assert(["income", "aid", "tax", "steal", "exchange", "assassinate", "coup"].includes(intent.action),
    "Ismeretlen online akció.");
  const actor = state.players.find(player => player.uid === actorUid);
  assert(actor.coins >= actionCost(intent.action), "Nincs elég érme ehhez az akcióhoz.");
  assert(legalAction(intent.action, actor.coins), "Az akció a jelenlegi érmeegyenleggel nem szabályos; 10 vagy több érménél puccsot kell indítani.");
  const needsTarget = ["steal", "assassinate", "coup"].includes(intent.action);
  if (needsTarget) {
    assert(isUid(intent.targetUid) && intent.targetUid !== actorUid &&
      state.players.some(player => player.uid === intent.targetUid && !player.eliminated),
    "Válassz egy másik, még játékban lévő célpontot.");
  } else {
    assert(intent.targetUid === null, "Ehhez az akcióhoz nem választható célpont.");
  }
  assert(intent.payload === null, "A kliens nem küldhet tetszőleges játékállapot-módosítást.");
  return true;
}


/**
 * Return the ordered players who may still react to the current public window.
 * Responses are collected in seat order, skipping eliminated players and the
 * acting player (or blocker during a block challenge). The host persists the
 * response set separately and closes the window only after every UID answers.
 */
export function onlineResponseOrder(state, respondedUids = []) {
  validateOnlineState(state);
  assert(isRecord(state.pending), "Nincs aktív válaszablak.");
  assert(Array.isArray(respondedUids) && respondedUids.every(isUid) &&
    new Set(respondedUids).size === respondedUids.length,
  "Érvénytelen online válaszlista.");
  const pending = state.pending;
  const excludedUid = pending.phase === "block-challenge"
    ? pending.blockerUid : pending.actorUid;
  let eligible = state.players.filter(player =>
    !player.eliminated && player.uid !== excludedUid
  );
  // A steal or assassination can only be blocked by its target. Foreign aid
  // may be blocked by any opponent; a block challenge may come from any
  // opponent other than the blocker.
  if (pending.phase === "block-response" &&
      ["steal", "assassinate"].includes(pending.action)) {
    eligible = eligible.filter(player => player.uid === pending.targetUid);
  }
  eligible.sort((a, b) => a.seat - b.seat);
  assert(respondedUids.every(uid => eligible.some(player => player.uid === uid)),
    "A válaszlistában nem jogosult játékos szerepel.");
  return eligible.filter(player => !respondedUids.includes(player.uid)).map(player => player.uid);
}

/**
 * Close a block-challenge window when nobody challenges the blocker.
 * The block stands and the action is cancelled; the actor's reserved
 * assassination/coup cost remains spent, as required by Coup.
 */
export function resolveOnlineUnchallengedBlock(state) {
  validateOnlineState(state);
  assert(state.status === "playing" && isRecord(state.pending) &&
    state.pending.phase === "block-challenge",
  "Nincs lezárható blokkolási kihívás.");
  const next = structuredClone(state);
  advanceOnlineTurn(next, next.pending.actorUid);
  validateOnlineState(next);
  return next;
}

/**
 * Validate a player's response to an open online reaction window.
 * Card indexes are accepted only for challenge/loss decisions; role names and
 * arbitrary state patches are never accepted from clients.
 */
export function validateOnlineReactionIntent(intent, state, actorUid) {
  validateOnlineState(state);
  assert(isRecord(intent) && state.status === "playing" && isRecord(state.pending),
    "Nincs aktív online reakció.");
  assert(intent.protocol === ONLINE_PROTOCOL_VERSION &&
    intent.gameId === state.gameId && intent.actorUid === actorUid &&
    Number.isSafeInteger(intent.baseRevision) && intent.baseRevision === state.revision,
  "Elavult vagy érvénytelen online válasz.");
  assert(isUid(actorUid) && state.players.some(player => player.uid === actorUid && !player.eliminated),
    "A válaszadó már nem aktív játékos.");
  const pending = state.pending;
  const eligible = onlineResponseOrder(state, []);
  const allowedKeys = keys => Object.keys(intent).every(key => keys.includes(key)) &&
    keys.every(key => Object.hasOwn(intent, key));
  const common = ["protocol", "gameId", "actorUid", "baseRevision"];
  if (pending.phase === "target-loss") {
    assert(allowedKeys([...common, "kind", "cardIndex"]) && actorUid === pending.targetUid && intent.kind === "lose" &&
      Number.isInteger(intent.cardIndex) && intent.cardIndex >= 0 && intent.cardIndex < 2,
    "A célpontnak egy saját, aktív lapot kell kiválasztania.");
    return true;
  }
  if (pending.phase === "exchange-select") {
    assert(allowedKeys([...common, "kind", "selectedIndexes"]) && actorUid === pending.actorUid && intent.kind === "exchange" &&
      Array.isArray(intent.selectedIndexes) &&
      intent.selectedIndexes.every(index => Number.isInteger(index) && index >= 0 && index < 4) &&
      new Set(intent.selectedIndexes).size === intent.selectedIndexes.length,
    "Érvénytelen privát csereválasztás.");
    return true;
  }
  assert(eligible.includes(actorUid), "Ez a játékos ebben a válaszablakban nem reagálhat.");
  if (intent.kind === "pass") {
    assert(allowedKeys([...common, "kind"]), "A passz válasz nem tartalmazhat további adatot.");
    return true;
  }
  if (intent.kind === "challenge" || intent.kind === "challenge-block") {
    assert(allowedKeys([...common, "kind", "cardIndex"]) &&
      pending.phase === (intent.kind === "challenge" ? "responses" : "block-challenge") &&
      Number.isInteger(intent.cardIndex) && intent.cardIndex >= 0 && intent.cardIndex < 2,
    "Ebben a fázisban nem lehet ilyen kihívást indítani.");
    return true;
  }
  if (intent.kind === "block") {
    assert(allowedKeys([...common, "kind", "role"]) &&
      ((pending.phase === "responses" && pending.action === "aid") ||
      (pending.phase === "block-response" && ["steal", "assassinate"].includes(pending.action) && actorUid === pending.targetUid)),
    "Ebben a fázisban nem lehet blokkolni.");
    assert(["duke", "captain", "ambassador", "contessa"].includes(intent.role),
      "Érvénytelen blokkolási szerep.");
    assert(canBlock(pending.action, intent.role, actorUid === pending.targetUid),
      "Ezzel a szereppel nem blokkolható az akció.");
    return true;
  }
  throw new TypeError("Ismeretlen online reakció.");
}
