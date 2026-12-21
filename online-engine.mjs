import { ROLE_IDS, validPlayerNames } from "./game-core.mjs";

export const ONLINE_PROTOCOL_VERSION = 1;
export const ONLINE_MAX_PLAYERS = 6;
export const ONLINE_MIN_PLAYERS = 2;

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
  assert(state.pending === null || isRecord(state.pending), "Érvénytelen függőben lévő online akció.");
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
