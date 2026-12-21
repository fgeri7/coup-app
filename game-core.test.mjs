import test from "node:test";
import assert from "node:assert/strict";
import { ROLE_IDS, createDeck, shuffle, deal, exchangeCards, finalizeExchange, mustCoup, canAssassinate, canCoup, nextAliveIndex, challengeOutcome, replaceInfluence, stolenCoins, legalAction, canBlock, actionGain, actionClaim, actionCost, chooseExchange, chooseInfluenceToLose, chooseTarget, validPlayerNames, canViewInfluence } from "./game-core.mjs";

test("the Coup deck has exactly three copies of each of five roles", () => {
  const deck = createDeck(() => 0.5);
  assert.equal(deck.length, 15);
  for (const role of ROLE_IDS) assert.equal(deck.filter(card => card === role).length, 3);
});

test("deal gives two cards per player and leaves the rest in the deck", () => {
  const deck = createDeck();
  const hands = deal(deck, 6);
  assert.equal(hands.length, 6);
  assert.ok(hands.every(hand => hand.length === 2));
  assert.equal(deck.length, 3);
});

test("deal rejects invalid player counts and insufficient cards", () => {
  assert.throws(() => deal(createDeck(), 1), RangeError);
  assert.throws(() => deal(["duke"], 2), RangeError);
});

test("exchange offers existing influence and up to two drawn cards", () => {
  const deck = ["duke", "captain", "assassin"];
  const result = exchangeCards(deck, ["contessa", null]);
  assert.equal(result.keepCount, 1);
  assert.deepEqual(result.options, ["contessa", "assassin", "captain"]);
  assert.deepEqual(deck, ["duke"]);
});

test("mandatory coup and action coin thresholds are correct", () => {
  assert.equal(mustCoup(9), false);
  assert.equal(mustCoup(10), true);
  assert.equal(canAssassinate(2), false);
  assert.equal(canAssassinate(3), true);
  assert.equal(canCoup(6), false);
  assert.equal(canCoup(7), true);
});


test("turn rotation skips eliminated players and wraps to the next living player", () => {
  const players = [
    { influence: ["duke", null] },
    { influence: [null, null] },
    { influence: ["captain", null] },
    { influence: [null, null] }
  ];
  assert.equal(nextAliveIndex(players, 0), 2);
  assert.equal(nextAliveIndex(players, 2), 0);
});

test("turn rotation reports no living players and rejects invalid indexes", () => {
  assert.equal(nextAliveIndex([{ influence: [null, null] }], 0), -1);
  assert.throws(() => nextAliveIndex([], 0), RangeError);
  assert.throws(() => nextAliveIndex([{ influence: ["duke"] }], 1), RangeError);
});


test("challenge outcome correctly assigns the lost influence", () => {
  assert.equal(challengeOutcome(true), "challenger-loses");
  assert.equal(challengeOutcome(false), "claimant-loses");
});

test("steal transfers at most two available coins", () => {
  assert.equal(stolenCoins(5), 2);
  assert.equal(stolenCoins(1), 1);
  assert.equal(stolenCoins(0), 0);
  assert.throws(() => stolenCoins(-1), RangeError);
});

test("action legality enforces assassination, coup and mandatory coup thresholds", () => {
  assert.equal(legalAction("assassinate", 2), false);
  assert.equal(legalAction("assassinate", 3), true);
  assert.equal(legalAction("coup", 6), false);
  assert.equal(legalAction("coup", 7), true);
  assert.equal(legalAction("tax", 10), false);
  assert.equal(legalAction("coup", 10), true);
});

test("coin thresholds and action legality reject fractional or unsafe balances", () => {
  assert.equal(canAssassinate(3.5), false);
  assert.equal(canCoup(7.5), false);
  assert.equal(mustCoup(10.5), false);
  assert.equal(legalAction("assassinate", 3.5), false);
  assert.equal(legalAction("tax", Number.MAX_SAFE_INTEGER + 1), false);
  assert.equal(legalAction("income", -1), false);
});


test("blocking permissions follow the official action and target rules", () => {
  assert.equal(canBlock("aid", "duke"), true);
  assert.equal(canBlock("aid", "captain"), false);
  assert.equal(canBlock("steal", "captain"), true);
  assert.equal(canBlock("steal", "ambassador"), true);
  assert.equal(canBlock("steal", "contessa"), false);
  assert.equal(canBlock("assassinate", "contessa", true), true);
  assert.equal(canBlock("assassinate", "contessa", false), false);
  assert.equal(canBlock("coup", "contessa", true), false);
});

test("role claims and coin rewards are mapped to the correct actions", () => {
  assert.equal(actionClaim("tax"), "duke");
  assert.equal(actionClaim("steal"), "captain");
  assert.equal(actionClaim("exchange"), "ambassador");
  assert.equal(actionClaim("assassinate"), "assassin");
  assert.equal(actionClaim("income"), null);
  assert.equal(actionGain("income"), 1);
  assert.equal(actionGain("aid"), 2);
  assert.equal(actionGain("tax"), 3);
  assert.equal(actionGain("unknown"), null);
});


test("action costs are charged only for assassination and coup", () => {
  assert.equal(actionCost("assassinate"), 3);
  assert.equal(actionCost("coup"), 7);
  assert.equal(actionCost("tax"), 0);
});

test("AI exchange keeps the strongest available roles and returns valid indexes", () => {
  const selected = chooseExchange(["ambassador", "duke", "contessa", "captain"], 2, 3, () => 0.5);
  assert.deepEqual(selected.sort(), [1, 3]);
  assert.equal(new Set(chooseExchange(["duke", "duke", "captain"], 2)).size, 2);
});

test("AI discards its least useful living influence and handles empty hands", () => {
  assert.equal(chooseInfluenceToLose(["duke", "ambassador"], 2), 1);
  assert.equal(chooseInfluenceToLose(["assassin", "duke"], 3), 0);
  assert.equal(chooseInfluenceToLose([null, null]), -1);
});

test("player names must be unique, non-empty and within the limit", () => {
  assert.equal(validPlayerNames(["Te", "Anna"]), true);
  assert.equal(validPlayerNames(["Anna", " anna "]), false);
  assert.equal(validPlayerNames(["", "Bence"]), false);
  assert.equal(validPlayerNames(["A".repeat(21), "Bence"]), false);
  assert.equal(validPlayerNames(["A"]), false);
});


test("shuffle preserves every card and rejects invalid random values", () => {
  const cards = ["duke", "captain", "assassin", "duke"];
  const shuffled = shuffle(cards, () => 0.25);
  assert.deepEqual([...shuffled].sort(), [...cards].sort());
  assert.deepEqual(cards, ["duke", "captain", "assassin", "duke"]);
  assert.throws(() => shuffle(cards, () => 1), RangeError);
  assert.throws(() => shuffle(cards, () => -0.1), RangeError);
  assert.throws(() => shuffle(null), TypeError);
});

test("exchange preserves the number of influence cards even with a nearly empty deck", () => {
  const deck = ["duke"];
  const hand = ["captain", "contessa"];
  const result = exchangeCards(deck, hand);
  assert.equal(result.keepCount, 2);
  assert.equal(result.options.length, 3);
  assert.equal(deck.length, 0);
  assert.deepEqual(result.options.slice(0, 2), hand);
});


test("deal validates the deck before mutating it", () => {
  assert.throws(() => deal(null, 2), TypeError);
  const invalid = ["duke", "captain", "not-a-role", "duke"];
  assert.throws(() => deal(invalid, 2), TypeError);
  assert.deepEqual(invalid, ["duke", "captain", "not-a-role", "duke"]);
});

test("exchange rejects invalid hands and decks without consuming cards", () => {
  const deck = ["duke", "unknown"];
  assert.throws(() => exchangeCards(deck, ["captain"]), TypeError);
  assert.deepEqual(deck, ["duke", "unknown"]);
  assert.throws(() => exchangeCards(["duke"], [null, null]), RangeError);
  assert.throws(() => exchangeCards(["duke"], ["unknown"]), TypeError);
});

test("AI exchange validates role, coin and random inputs", () => {
  assert.throws(() => chooseExchange(["unknown"], 1), RangeError);
  assert.throws(() => chooseExchange(["duke"], 1, -1), TypeError);
  assert.throws(() => chooseExchange(["duke"], 1, 2, () => 1), RangeError);
  assert.throws(() => chooseExchange(["duke"], 1, 2, null), TypeError);
});

test("AI influence loss rejects invalid role and coin values", () => {
  assert.throws(() => chooseInfluenceToLose(["unknown"]), RangeError);
  assert.throws(() => chooseInfluenceToLose(["duke"], -1), RangeError);
});


test("player-name validation rejects invalid length configuration", () => {
  assert.equal(validPlayerNames(["Anna", "Bence"], 0), false);
  assert.equal(validPlayerNames(["Anna", "Bence"], -1), false);
  assert.equal(validPlayerNames(["Anna", "Bence"], 2.5), false);
  assert.equal(validPlayerNames(["Anna", "Bence"], 5), true);
});

test("exchange conserves every card across the hand and deck", () => {
  const deck = ["duke", "assassin", "captain", "contessa"];
  const hand = ["ambassador", "duke"];
  const before = [...deck, ...hand].sort();
  const result = exchangeCards(deck, hand);
  const kept = [result.options[0], result.options[2]];
  const returned = result.options.filter((_, index) => ![0, 2].includes(index));
  const after = [...deck, ...kept, ...returned].sort();
  assert.deepEqual(after, before);
  assert.equal(kept.length, hand.length);
});


test("successful challenge replacement returns the revealed card and preserves hand size", () => {
  const deck = ["duke", "captain", "assassin"];
  const hand = ["ambassador", null];
  const result = replaceInfluence(deck, hand, 0, () => 0.5);
  assert.equal(result.replaced, "ambassador");
  assert.equal(result.influence.length, 2);
  assert.equal(result.influence[1], null);
  assert.ok(ROLE_IDS.includes(result.influence[0]));
  assert.equal(result.deck.length, 3);
  assert.deepEqual(hand, ["ambassador", null]);
  assert.deepEqual(deck, ["duke", "captain", "assassin"]);
  assert.deepEqual([...result.deck, ...result.influence.filter(Boolean)].sort(),
    ["duke", "captain", "assassin", "ambassador"].sort());
});

test("influence replacement rejects eliminated slots and malformed state without mutation", () => {
  const deck = ["duke"];
  const hand = [null, "captain"];
  assert.throws(() => replaceInfluence(deck, hand, 0), RangeError);
  assert.throws(() => replaceInfluence(deck, hand, 2), RangeError);
  assert.throws(() => replaceInfluence(["bad"], hand, 1), TypeError);
  assert.throws(() => replaceInfluence(deck, hand, 1, null), TypeError);
  assert.deepEqual(deck, ["duke"]);
  assert.deepEqual(hand, [null, "captain"]);
});


test("live local games reveal only the active human player's own influence", () => {
  const human = { ai: false };
  const ai = { ai: true };
  const otherHuman = { ai: false };
  assert.equal(canViewInfluence(human, human), true);
  assert.equal(canViewInfluence(human, ai), false);
  assert.equal(canViewInfluence(ai, ai), false);
  assert.equal(canViewInfluence(human, otherHuman), false);
  assert.equal(canViewInfluence(human, ai, true), true);
  assert.equal(canViewInfluence(null, human, true), true);
});


test("finalizeExchange keeps the exact hand size and conserves every card", () => {
  const deck = ["duke", "assassin"];
  const options = ["captain", "ambassador", "contessa", "duke"];
  const before = [...deck, ...options].sort();
  const result = finalizeExchange(deck, options, [1, 3], 2, () => 0.4);
  assert.deepEqual(result.influence, ["ambassador", "duke"]);
  assert.deepEqual([...result.deck, ...result.influence].sort(), before);
  assert.equal(result.deck.length, 4);
  assert.throws(() => finalizeExchange(deck, options, [1, 1], 2), RangeError);
  assert.throws(() => finalizeExchange(deck, options, [1], 2), RangeError);
  assert.throws(() => finalizeExchange(deck, options, [8, 1], 2), RangeError);
  assert.deepEqual(deck, ["duke", "assassin"]);
});

test("AI exchange requires one or two distinct cards to keep", () => {
  assert.throws(() => chooseExchange(["duke"], 0), RangeError);
  assert.throws(() => chooseExchange(["duke", "captain", "contessa"], 3), RangeError);
  assert.throws(() => chooseExchange(["duke"], 2), RangeError);
  assert.deepEqual(chooseExchange(["duke", "captain"], 1, 2, () => 0.5).length, 1);
});

test("coin transfers reject fractional and unsafe integer states", () => {
  assert.throws(() => stolenCoins(1.5), RangeError);
  assert.throws(() => stolenCoins(Number.MAX_SAFE_INTEGER + 1), RangeError);
  assert.throws(() => stolenCoins(2, 1.5), RangeError);
});


test("AI chooses action-aware living targets without mutating player state", () => {
  const players = [
    { name: "rich", coins: 8, influence: ["duke", "captain"] },
    { name: "weak", coins: 2, influence: ["assassin", null] },
    { name: "out", coins: 20, influence: [null, null] }
  ];
  assert.equal(chooseTarget(players, "steal", () => 0.5).name, "rich");
  assert.equal(chooseTarget(players, "coup", () => 0.5).name, "weak");
  assert.equal(chooseTarget(players, "assassinate", () => 0.5).name, "weak");
  assert.equal(players[0].coins, 8);
  assert.throws(() => chooseTarget(players, "tax"), TypeError);
  assert.throws(() => chooseTarget([{ coins: 0, influence: [null, null] }], "coup"), RangeError);
  assert.throws(() => chooseTarget(players, "steal", () => 1), RangeError);
});
