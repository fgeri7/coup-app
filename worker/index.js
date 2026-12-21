import { createDeck, deal } from "../game-core.mjs";
import {
  createOnlineState, publicOnlineState, privateOnlineHand,
  beginOnlineAction, beginOnlineBlock, resolveUncontestedOnlineAction, resolveOnlineClaimChallenge,
  resolveOnlineBlockChallenge, resolveOnlineUnchallengedAction,
  resolveOnlineUnchallengedBlock, resolveOnlineUnblockedAction, resolveOnlineTargetInfluenceLoss,
  beginOnlineExchange, finalizeOnlineExchange, validateOnlineReactionIntent,
  onlineResponseOrder
} from "../online-engine.mjs";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "access-control-allow-origin": "*", "access-control-allow-headers": "authorization,content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS" }
});
const fail = (message, status = 400) => json({ error: message }, status);
const uidPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const roomPattern = /^[A-Z0-9]{6}$/;

async function verifyFirebaseToken(request, env) {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Firebase-bejelentkezés szükséges.");
  const decode = value => JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/")));
  const head = decode(parts[0]), payload = decode(parts[1]);
  if (head.alg !== "RS256" || !head.kid || payload.aud !== env.FIREBASE_PROJECT_ID ||
      payload.iss !== "https://securetoken.google.com/" + env.FIREBASE_PROJECT_ID ||
      typeof payload.sub !== "string" || payload.sub.length < 1 ||
      !Number.isFinite(payload.exp) || payload.exp * 1000 <= Date.now() ||
      !Number.isFinite(payload.iat) || payload.iat * 1000 > Date.now() + 60000) {
    throw new Error("Érvénytelen vagy lejárt Firebase-token.");
  }
  const response = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com", { cf: { cacheTtl: 3600 } });
  if (!response.ok) throw new Error("A hitelesítési szolgáltatás nem érhető el.");
  const keys = await response.json();
  const jwk = keys.keys.find(key => key.kid === head.kid);
  if (!jwk) throw new Error("Ismeretlen hitelesítési kulcs.");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const signature = Uint8Array.from(atob(parts[2].replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const signed = new TextEncoder().encode(parts[0] + "." + parts[1]);
  if (!await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signed)) throw new Error("Hibás hitelesítési aláírás.");
  return { uid: payload.sub };
}
const randomIndex = length => crypto.getRandomValues(new Uint32Array(1))[0] % length;
const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
const randomRoom = () => String(randomIndex(900000) + 100000);
const cleanName = value => String(value || "").trim().replace(/[<>]/g, "").slice(0, 20);

export class CoupRoom {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.data = null; }
  async load() { this.data ??= await this.ctx.storage.get("room") || null; return this.data; }
  async save() { await this.ctx.storage.put("room", this.data); }
  async fetch(request) {
    if (request.method === "OPTIONS") return json({});
    try {
      const url = new URL(request.url);
      if (url.pathname === "/ws" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
        return this.connectWebSocket();
      }
      const user = await verifyFirebaseToken(request, this.env);
      const body = request.method === "POST" ? await request.json() : {};
      return await this.ctx.blockConcurrencyWhile(async () => {
        await this.load();
        const path = url.pathname;
        if (path === "/create" && request.method === "POST") return await this.create(user.uid, body);
        if (path === "/join" && request.method === "POST") return await this.join(user.uid, body);
        if (!this.data) return fail("A szoba nem található.", 404);
        if (path === "/state" && request.method === "GET") return this.snapshot(user.uid);
        if (path === "/start" && request.method === "POST") return await this.start(user.uid);
        if (path === "/action" && request.method === "POST") return await this.action(user.uid, body);
        if (path === "/respond" && request.method === "POST") return await this.respond(user.uid, body);
        if (path === "/leave" && request.method === "POST") return await this.leave(user.uid);
        return fail("Ismeretlen művelet.", 404);
      });
    } catch (error) { return fail(error.message || "Szerverhiba.", 400); }
  }
  async create(uid, body) {
    if (this.data) return fail("A szobakód már foglalt.", 409);
    const name = cleanName(body.name);
    if (!name) return fail("Adj meg egy játékosnevet.");
    this.data = { status: "waiting", hostUid: uid, players: [{ uid, name, seat: 0 }],
      game: null, hands: null, deck: null, responded: [], exchangeOptions: null, updatedAt: Date.now() };
    await this.save();
    await this.ctx.storage.setAlarm(Date.now() + 30 * 60 * 1000);
    await this.broadcast();
    return json({ ok: true, room: this.data.players, status: "waiting" });
  }
  async join(uid, body) {
    const name = cleanName(body.name);
    if (!name) return fail("Adj meg egy játékosnevet.");
    const existing = this.data.players.find(p => p.uid === uid);
    if (existing) return json({ ok: true, status: this.data.status, players: this.data.players, rejoined: true });
    if (this.data.status !== "waiting") return fail("A játék már elindult.", 409);
    if (this.data.players.length >= 6) return fail("A szoba megtelt.", 409);
    if (this.data.players.some(p => p.name.toLocaleLowerCase("hu") === name.toLocaleLowerCase("hu"))) return fail("Ez a név már foglalt.");
    this.data.players.push({ uid, name, seat: this.data.players.length });
    this.data.updatedAt = Date.now(); await this.save();
    await this.ctx.storage.setAlarm(Date.now() + 30 * 60 * 1000);
    await this.broadcast();
    return json({ ok: true, status: this.data.status, players: this.data.players });
  }
  member(uid) { return this.data.players.some(p => p.uid === uid); }
  snapshotData(uid) {
    return { status: this.data.status, hostUid: this.data.hostUid, players: this.data.players,
      public: this.data.game ? publicOnlineState(this.data.game) : null,
      hand: this.data.hands && this.data.hands[uid] ? privateOnlineHand(this.data.hands, uid) : null,
      isHost: uid === this.data.hostUid,
      responsesRemaining: this.data.game?.pending ? onlineResponseOrder(this.data.game, this.data.responded).length : 0,
      responseQueue: this.data.game?.pending ? onlineResponseOrder(this.data.game, this.data.responded) : [],
      exchangeOptions: this.data.exchangeOptions?.uid === uid ? this.data.exchangeOptions.cards : null };
  }
  snapshot(uid) {
    if (!this.member(uid)) return fail("Nem vagy tagja ennek a szobának.", 403);
    return json(this.snapshotData(uid));
  }
  connectWebSocket() {
    const pair = new WebSocketPair();
    const client = pair[0], server = pair[1];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(socket, message) {
    try {
      const attachment = socket.deserializeAttachment();
      if (!attachment?.uid) {
        const payload = JSON.parse(typeof message === "string" ? message : new TextDecoder().decode(message));
        if (payload.type !== "auth" || typeof payload.token !== "string") throw new Error("WebSocket-hitelesítés szükséges.");
        const user = await verifyFirebaseToken(new Request("https://internal.invalid", {
          headers: { authorization: "Bearer " + payload.token }
        }), this.env);
        await this.load();
        if (!this.member(user.uid)) throw new Error("Nem vagy tagja ennek a szobának.");
        socket.serializeAttachment({ uid: user.uid });
        socket.send(JSON.stringify(this.snapshotData(user.uid)));
        return;
      }
    } catch (error) {
      try { socket.send(JSON.stringify({ error: error.message })); socket.close(1008, "Unauthorized"); } catch {}
    }
  }
  async broadcast() {
    for (const socket of this.ctx.getWebSockets()) {
      try {
        const attachment = socket.deserializeAttachment();
        if (!this.data) {
          socket.send(JSON.stringify({ closed: true }));
          socket.close(1000, "Room closed");
        } else if (attachment?.uid && this.member(attachment.uid)) {
          socket.send(JSON.stringify(this.snapshotData(attachment.uid)));
        }
      } catch { try { socket.close(1011, "State sync failed"); } catch {} }
    }
  }
  async start(uid) {
    if (uid !== this.data.hostUid) return fail("Csak a házigazda indíthatja el.", 403);
    if (this.data.status !== "waiting" || this.data.players.length < 2) return fail("Legalább két játékos szükséges.");
    const deck = createDeck(random);
    const hands = deal(deck, this.data.players.length);
    const handsByUid = Object.fromEntries(this.data.players.map((p, i) => [p.uid, hands[i]]));
    const gameId = crypto.randomUUID();
    this.data.game = createOnlineState(this.data.players, deck, hands, uid, gameId);
    this.data.deck = deck; this.data.hands = handsByUid;
    this.data.status = "playing"; this.data.responded = [];
    await this.ctx.storage.deleteAlarm();
    this.data.updatedAt = Date.now(); await this.save();
    await this.broadcast();
    return json({ ok: true, public: publicOnlineState(this.data.game) });
  }
  async action(uid, intent) {
    if (!this.member(uid) || this.data.status !== "playing") return fail("A játék nem aktív.", 403);
    try {
      this.data.game = beginOnlineAction(this.data.game, intent, uid);
      this.data.responded = [];
      if (this.data.game.pending.phase === "resolve") this.data.game = resolveUncontestedOnlineAction(this.data.game);
      this.data.updatedAt = Date.now(); await this.save();
      if (this.data.game.pending) await this.ctx.storage.setAlarm(Date.now() + 45000);
      await this.broadcast();
      return this.snapshot(uid);
    } catch (error) { return fail(error.message); }
  }
  async respond(uid, intent) {
    if (!this.member(uid) || this.data.status !== "playing") return fail("A játék nem aktív.", 403);
    try {
      const state = this.data.game;
      validateOnlineReactionIntent(intent, state, uid);
      const pending = state.pending;
      if (pending.phase !== "target-loss" && pending.phase !== "exchange-select") {
        const queue = onlineResponseOrder(state, this.data.responded);
        if (queue[0] !== uid) throw new Error("Már válaszoltál, vagy még nem te következel a reakciósorrendben.");
      }
      if (pending.phase === "target-loss") {
        const result = resolveOnlineTargetInfluenceLoss(state, this.data.hands, uid, intent.cardIndex);
        this.data.game = result.state; this.data.hands = result.handsByUid;
      } else if (pending.phase === "exchange-select") {
        const result = finalizeOnlineExchange(state, this.data.hands, this.data.deck,
          this.data.exchangeOptions.cards, intent.selectedIndexes, random);
        this.data.game = result.state; this.data.hands = result.handsByUid; this.data.deck = result.deck;
        this.data.exchangeOptions = null;
      } else if (intent.kind === "challenge" || intent.kind === "challenge-block") {
        const result = intent.kind === "challenge"
          ? resolveOnlineClaimChallenge(state, this.data.hands, this.data.deck, uid, intent.cardIndex, random)
          : resolveOnlineBlockChallenge(state, this.data.hands, this.data.deck, uid, intent.cardIndex, random);
        this.data.game = result.state; this.data.hands = result.handsByUid; this.data.deck = result.deck;
        this.data.responded = [];
        if (this.data.game.pending?.phase === "exchange") {
          const exchange = beginOnlineExchange(this.data.game, this.data.hands, this.data.deck);
          this.data.game = exchange.state;
          this.data.deck = exchange.deck;
          this.data.exchangeOptions = { uid: exchange.actorUid, cards: exchange.options };
        }
      } else if (intent.kind === "block") {
        this.data.game = beginOnlineBlock(state, uid, intent.role);
        this.data.responded = [];
      } else {
        this.data.responded = [...new Set([...this.data.responded, uid])];
        if (onlineResponseOrder(state, this.data.responded).length === 0) {
          if (pending.phase === "block-challenge") {
            this.data.game = resolveOnlineUnchallengedBlock(state);
          } else if (pending.phase === "block-response") {
            this.data.game = resolveOnlineUnblockedAction(state);
          } else {
            this.data.game = resolveOnlineUnchallengedAction(state);
            if (this.data.game.pending?.phase === "exchange") {
              const exchange = beginOnlineExchange(this.data.game, this.data.hands, this.data.deck);
              this.data.game = exchange.state;
              this.data.deck = exchange.deck;
              this.data.exchangeOptions = { uid: exchange.actorUid, cards: exchange.options };
            }
          }
          this.data.responded = [];
        }
      }
      if (this.data.game.status === "finished") this.data.status = "finished";
      this.data.updatedAt = Date.now(); await this.save();
      if (this.data.game.status === "finished") await this.ctx.storage.setAlarm(Date.now() + 24 * 60 * 60 * 1000);
      else if (this.data.game.pending) await this.ctx.storage.setAlarm(Date.now() + 45000);
      else await this.ctx.storage.deleteAlarm();
      await this.broadcast();
      return this.snapshot(uid);
    } catch (error) { return fail(error.message); }
  }
  async leave(uid) {
    if (!this.member(uid)) return fail("Nem vagy tagja a szobának.", 403);
    if (this.data.status === "playing") return fail("A parti közben a kilépés nem engedélyezett.");
    this.data.players = this.data.players.filter(p => p.uid !== uid).map((p, i) => ({ ...p, seat: i }));
    if (!this.data.players.length) { this.data = null; await this.ctx.storage.delete("room"); }
    else if (uid === this.data.hostUid) { this.data = null; await this.ctx.storage.delete("room"); }
    else await this.save();
    await this.broadcast();
    return json({ ok: true });
  }
  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      await this.load();
      if (this.data?.status === "waiting") {
        this.data = null;
        await this.ctx.storage.deleteAll();
        await this.broadcast();
        return;
      }
      if (this.data?.status !== "playing" || !this.data.game?.pending) {
        if (this.data?.status === "finished") await this.ctx.storage.deleteAll();
        return;
      }
      const state = this.data.game;
      const pending = state.pending;
      if (pending.phase === "target-loss") {
        const hand = this.data.hands[pending.targetUid];
        const cardIndex = hand.findIndex(Boolean);
        if (cardIndex >= 0) {
          const result = resolveOnlineTargetInfluenceLoss(state, this.data.hands, pending.targetUid, cardIndex);
          this.data.game = result.state;
          this.data.hands = result.handsByUid;
        }
      } else if (pending.phase === "exchange-select") {
        const count = state.players.find(player => player.uid === pending.actorUid).influenceCount;
        const indexes = Array.from({ length: this.data.exchangeOptions.cards.length }, (_, i) => i);
        for (let i = indexes.length - 1; i > 0; i--) {
          const j = randomIndex(i + 1);
          [indexes[i], indexes[j]] = [indexes[j], indexes[i]];
        }
        indexes.length = count;
        const result = finalizeOnlineExchange(state, this.data.hands, this.data.deck,
          this.data.exchangeOptions.cards, indexes, random);
        this.data.game = result.state;
        this.data.hands = result.handsByUid;
        this.data.deck = result.deck;
        this.data.exchangeOptions = null;
      } else {
        const queue = onlineResponseOrder(state, this.data.responded);
        if (queue.length) this.data.responded.push(queue[0]);
        if (onlineResponseOrder(state, this.data.responded).length === 0) {
          if (pending.phase === "block-challenge") this.data.game = resolveOnlineUnchallengedBlock(state);
          else if (pending.phase === "block-response") this.data.game = resolveOnlineUnblockedAction(state);
          else {
            this.data.game = resolveOnlineUnchallengedAction(state);
            if (this.data.game.pending?.phase === "exchange") {
              const exchange = beginOnlineExchange(this.data.game, this.data.hands, this.data.deck);
              this.data.game = exchange.state;
              this.data.deck = exchange.deck;
              this.data.exchangeOptions = { uid: exchange.actorUid, cards: exchange.options };
            }
          }
          this.data.responded = [];
        }
      }
      if (this.data.game.status === "finished") this.data.status = "finished";
      this.data.updatedAt = Date.now();
      await this.save();
      await this.broadcast();
      if (this.data.game.status === "finished") await this.ctx.storage.setAlarm(Date.now() + 24 * 60 * 60 * 1000);
      else if (this.data.game.pending) await this.ctx.storage.setAlarm(Date.now() + 45000);
      else await this.ctx.storage.deleteAlarm();
    });
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return json({});
    const url = new URL(request.url);
    const roomId = url.pathname.split("/").filter(Boolean)[0];
    if (!roomId || !roomPattern.test(roomId)) return fail("Érvénytelen szobakód.");
    const id = env.COUP_ROOMS.idFromName(roomId);
    return env.COUP_ROOMS.get(id).fetch(new Request(new URL(url.pathname.slice(roomId.length + 1) || "/", url), request));
  }
};
