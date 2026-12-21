export const ROLE_IDS = Object.freeze(["duke","assassin","captain","ambassador","contessa"]);

export function createDeck(random = Math.random) {
  const deck = ROLE_IDS.flatMap(role => [role, role, role]);
  return shuffle(deck, random);
}

export function shuffle(cards, random = Math.random) {
  if (!Array.isArray(cards) || typeof random !== "function") {
    throw new TypeError("A keveréshez kártyatömb és véletlenszám-generátor szükséges.");
  }
  const result = [...cards];
  for (let i = result.length - 1; i > 0; i--) {
    const value = random();
    if (!Number.isFinite(value) || value < 0 || value >= 1) {
      throw new RangeError("A véletlenszám-generátornak 0 és 1 közötti értéket kell adnia.");
    }
    const j = Math.floor(value * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function deal(deck, playerCount, cardsPerPlayer = 2) {
  if (!Array.isArray(deck)) throw new TypeError("Az osztáshoz paklitömb szükséges.");
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 6) {
    throw new RangeError("A játékosok száma 2 és 6 között lehet.");
  }
  if (!Number.isInteger(cardsPerPlayer) || cardsPerPlayer < 1 || deck.length < playerCount * cardsPerPlayer) {
    throw new RangeError("Nincs elég lap az osztáshoz.");
  }
  if (deck.some(card => !ROLE_IDS.includes(card))) {
    throw new TypeError("A pakli ismeretlen szerepkártyát tartalmaz.");
  }
  return Array.from({ length: playerCount }, () =>
    Array.from({ length: cardsPerPlayer }, () => deck.pop())
  );
}

export function exchangeCards(deck, influence) {
  if (!Array.isArray(deck) || !Array.isArray(influence)) {
    throw new TypeError("A cseréhez pakli és befolyáslap-tömb szükséges.");
  }
  if (influence.some(card => card !== null && !ROLE_IDS.includes(card)) ||
      deck.some(card => !ROLE_IDS.includes(card))) {
    throw new TypeError("A csere ismeretlen szerepkártyát tartalmaz.");
  }
  const current = influence.filter(Boolean);
  if (current.length < 1 || current.length > 2) {
    throw new RangeError("A cserélő játékosnak 1 vagy 2 befolyáslappal kell rendelkeznie.");
  }
  const drawn = Array.from({ length: Math.min(2, deck.length) }, () => deck.pop());
  return { options: [...current, ...drawn], keepCount: current.length };
}


/**
 * Finalize an Ambassador exchange without losing or duplicating cards.
 * selectedIndexes must contain exactly one distinct index per living influence.
 */
export function finalizeExchange(deck, options, selectedIndexes, keepCount, random = Math.random) {
  if (!Array.isArray(deck) || !Array.isArray(options) || !Array.isArray(selectedIndexes)) {
    throw new TypeError("A csere lezárásához tömbök szükségesek.");
  }
  if (deck.some(card => !ROLE_IDS.includes(card)) || options.some(card => !ROLE_IDS.includes(card))) {
    throw new TypeError("A csere ismeretlen szerepkártyát tartalmaz.");
  }
  if (!Number.isInteger(keepCount) || keepCount < 1 || keepCount > 2 || keepCount > options.length ||
      selectedIndexes.length !== keepCount ||
      selectedIndexes.some(index => !Number.isInteger(index) || index < 0 || index >= options.length) ||
      new Set(selectedIndexes).size !== selectedIndexes.length) {
    throw new RangeError("Pontosan a megadott számú, különböző cserekártyát kell kiválasztani.");
  }
  const kept = selectedIndexes.map(index => options[index]);
  const returned = options.filter((_, index) => !selectedIndexes.includes(index));
  return { deck: shuffle([...deck, ...returned], random), influence: kept };
}

export function mustCoup(coins) { return Number.isSafeInteger(coins) && coins >= 10; }
export function canAssassinate(coins) { return Number.isSafeInteger(coins) && coins >= 3; }
export function canCoup(coins) { return Number.isSafeInteger(coins) && coins >= 7; }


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

/**
 * A successfully challenged claim is returned to the deck and replaced.
 * Inputs are never mutated; the returned hand keeps its original length.
 */
export function replaceInfluence(deck, influence, index, random = Math.random) {
  if (!Array.isArray(deck) || !Array.isArray(influence)) {
    throw new TypeError("A cseréhez pakli és befolyáslap-tömb szükséges.");
  }
  if (deck.some(card => !ROLE_IDS.includes(card)) ||
      influence.some(card => card !== null && !ROLE_IDS.includes(card))) {
    throw new TypeError("A pakli vagy a kéz ismeretlen szerepkártyát tartalmaz.");
  }
  if (!Number.isInteger(index) || index < 0 || index >= influence.length || influence[index] === null) {
    throw new RangeError("A cserélendő befolyáslap indexe érvénytelen.");
  }
  if (typeof random !== "function") throw new TypeError("A keveréshez függvény szükséges.");
  const nextDeck = shuffle([...deck, influence[index]], random);
  if (!nextDeck.length) throw new RangeError("A cseréhez nem maradt lap a pakliban.");
  const nextInfluence = [...influence];
  nextInfluence[index] = nextDeck.pop();
  return { deck: nextDeck, influence: nextInfluence, replaced: influence[index] };
}

export function stolenCoins(targetCoins, limit = 2) {
  if (!Number.isSafeInteger(targetCoins) || targetCoins < 0 || !Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError("Érvénytelen érmeérték.");
  }
  return Math.min(Math.floor(targetCoins), limit);
}

export function legalAction(action, coins) {
  if (!Number.isSafeInteger(coins) || coins < 0) return false;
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


export function actionCost(action) {
  return ({ assassinate: 3, coup: 7 })[action] ?? 0;
}

export function chooseExchange(options, keepCount, coins = 2, random = Math.random) {
  if (!Array.isArray(options) || options.some(role => !ROLE_IDS.includes(role)) ||
      !Number.isInteger(keepCount) || keepCount < 1 || keepCount > 2 || keepCount > options.length) {
    throw new RangeError("Érvénytelen csereválasztás.");
  }
  if (!Number.isFinite(coins) || coins < 0 || typeof random !== "function") {
    throw new TypeError("Érvénytelen AI-csereparaméter.");
  }
  const weights = { duke: 5, captain: 4, assassin: coins >= 3 ? 4 : 2, contessa: 3, ambassador: 2 };
  return options.map((role, index) => {
    const tie = random();
    if (!Number.isFinite(tie) || tie < 0 || tie >= 1) {
      throw new RangeError("A véletlenszám-generátornak 0 és 1 közötti értéket kell adnia.");
    }
    return { role, index, weight: weights[role], tie };
  }).sort((a, b) => b.weight - a.weight || a.tie - b.tie)
    .slice(0, keepCount).map(item => item.index);
}

export function chooseInfluenceToLose(influence, coins = 2) {
  if (!Array.isArray(influence)) throw new TypeError("A befolyásnak tömbnek kell lennie.");
  if (!Number.isFinite(coins) || coins < 0 ||
      influence.some(role => role !== null && !ROLE_IDS.includes(role))) {
    throw new RangeError("Érvénytelen befolyás vagy érmeérték.");
  }
  const weights = { duke: 5, captain: 4, assassin: coins >= 3 ? 4 : 2, contessa: 3, ambassador: 2 };
  const alive = influence.map((role, index) => ({ role, index, weight: weights[role] ?? 0 })).filter(item => item.role);
  if (!alive.length) return -1;
  return alive.sort((a, b) => a.weight - b.weight)[0].index;
}


/** Select a living AI target using action-aware priorities. */
export function chooseTarget(players, action, random = Math.random) {
  if (!Array.isArray(players) || typeof random !== "function" ||
      !["steal", "assassinate", "coup"].includes(action)) {
    throw new TypeError("Érvénytelen AI-célpontválasztás.");
  }
  const candidates = players.filter(player =>
    player && Array.isArray(player.influence) && player.influence.some(Boolean) &&
    Number.isSafeInteger(player.coins) && player.coins >= 0
  );
  if (!candidates.length) throw new RangeError("Nincs választható élő célpont.");
  const ranked = candidates.map(player => {
    const tie = random();
    if (!Number.isFinite(tie) || tie < 0 || tie >= 1) {
      throw new RangeError("A véletlenszám-generátornak 0 és 1 közötti értéket kell adnia.");
    }
    const influences = player.influence.filter(Boolean).length;
    const primary = action === "steal" ? player.coins : -influences;
    const secondary = action === "steal" ? -influences : player.coins;
    return { player, primary, secondary, tie };
  });
  ranked.sort((a, b) => b.primary - a.primary || b.secondary - a.secondary || a.tie - b.tie);
  return ranked[0].player;
}

export function validPlayerNames(names, maxLength = 20) {
  if (!Array.isArray(names) || names.length < 2 || names.length > 6 ||
      !Number.isInteger(maxLength) || maxLength < 1) return false;
  const normalized = names.map(name => typeof name === "string" ? name.trim().toLocaleLowerCase("hu") : "");
  return normalized.every(name => name.length > 0 && name.length <= maxLength)
    && new Set(normalized).size === normalized.length;
}


/**
 * Local pass-and-play privacy: only the active human may see their own
 * influence during a live game. AI hands stay hidden until the game ends.
 */
export function canViewInfluence(viewer, subject, gameOver = false) {
  return Boolean(gameOver || (viewer && subject && viewer === subject && !subject.ai));
}
