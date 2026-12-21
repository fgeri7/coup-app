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
