export const ROLE_IDS = Object.freeze(["duke","assassin","captain","ambassador","contessa"]);

export function createDeck(random = Math.random) {
  const deck = ROLE_IDS.flatMap(role => [role, role, role]);
  return shuffle(deck, random);
}

export function shuffle(cards, random = Math.random) {
  const result = [...cards];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function deal(deck, playerCount, cardsPerPlayer = 2) {
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 6) {
    throw new RangeError("A játékosok száma 2 és 6 között lehet.");
  }
  if (!Number.isInteger(cardsPerPlayer) || cardsPerPlayer < 1 || deck.length < playerCount * cardsPerPlayer) {
    throw new RangeError("Nincs elég lap az osztáshoz.");
  }
  return Array.from({ length: playerCount }, () =>
    Array.from({ length: cardsPerPlayer }, () => deck.pop())
  );
}

export function exchangeCards(deck, influence, random = Math.random) {
  const drawn = Array.from({ length: Math.min(2, deck.length) }, () => deck.pop());
  const options = [...influence.filter(Boolean), ...drawn];
  const keepCount = influence.filter(Boolean).length;
  return { options, keepCount };
}

export function mustCoup(coins) { return coins >= 10; }
export function canAssassinate(coins) { return coins >= 3; }
export function canCoup(coins) { return coins >= 7; }


export function nextAliveIndex(players, currentIndex) {
  if (!Array.isArray(players) || players.length === 0) {
    throw new RangeError("A játékhoz legalább egy játékos szükséges.");
  }
  if (!Number.isInteger(currentIndex) || currentIndex < 0 || currentIndex >= players.length) {
    throw new RangeError("Érvénytelen aktuális játékosindex.");
  }
  for (let offset = 1; offset <= players.length; offset++) {
    const index = (currentIndex + offset) % players.length;
    const player = players[index];
    const alive = Array.isArray(player?.influence) && player.influence.some(Boolean);
    if (alive) return index;
  }
  return -1;
}


export function challengeOutcome(claimantHasRole) {
  return claimantHasRole ? "challenger-loses" : "claimant-loses";
}

export function stolenCoins(targetCoins, limit = 2) {
  if (!Number.isFinite(targetCoins) || targetCoins < 0 || !Number.isInteger(limit) || limit < 0) {
    throw new RangeError("Érvénytelen érmeérték.");
  }
  return Math.min(Math.floor(targetCoins), limit);
}

export function legalAction(action, coins) {
  if (!Number.isFinite(coins) || coins < 0) return false;
  if (mustCoup(coins)) return action === "coup";
  if (action === "coup") return canCoup(coins);
  if (action === "assassinate") return canAssassinate(coins);
  return ["income","aid","tax","steal","exchange"].includes(action);
}


export function canBlock(action, role, isTarget = false) {
  if (action === "aid") return role === "duke";
  if (action === "steal") return role === "captain" || role === "ambassador";
  if (action === "assassinate") return isTarget && role === "contessa";
  return false;
}

export function actionGain(action) {
  return ({ income: 1, aid: 2, tax: 3, steal: 0, exchange: 0, assassinate: 0, coup: 0 })[action] ?? null;
}

export function actionClaim(action) {
  return ({ tax: "duke", steal: "captain", exchange: "ambassador", assassinate: "assassin" })[action] ?? null;
}
