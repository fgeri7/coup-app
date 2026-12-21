import test from "node:test";
import assert from "node:assert/strict";
import { ROLE_IDS, createDeck, deal, exchangeCards, mustCoup, canAssassinate, canCoup } from "./game-core.mjs";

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
