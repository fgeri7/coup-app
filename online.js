import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, onSnapshot, runTransaction, serverTimestamp, deleteDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { createDeck, deal } from "./game-core.mjs";
import { createOnlineState, publicOnlineState, privateOnlineHand } from "./online-engine.mjs";

const firebaseConfig = {
  apiKey: "AIzaSyBX_qyGCvewxA6BioPDqsOp5jjQxBxnFZg",
  authDomain: "coup-game-490ba.firebaseapp.com",
  projectId: "coup-game-490ba",
  storageBucket: "coup-game-490ba.firebasestorage.app",
  messagingSenderId: "589803764675",
  appId: "1:589803764675:web:682dc5ea0faf3555e2db76",
  measurementId: "G-GR3V1W05QD"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = selector => document.querySelector(selector);
let stopRoom = null;
let stopPlayers = null;
let stopGame = null;
let stopHand = null;
let sessionId = 0;
let busy = false;

function show(html) {
  $("#modalBody").innerHTML = html;
  if (!$("#modal").open) $("#modal").showModal();
}
function close() {
  if ($("#modal").open) $("#modal").close();
}
function code() {
  return String(Math.floor(100000 + Math.random() * 900000));
}
function safeName(value) {
  return String(value || "").trim().replace(/[<>]/g, "").slice(0, 20);
}
function cleanup() {
  sessionId++;
  stopRoom?.();
  stopPlayers?.();
  stopGame?.();
  stopHand?.();
  stopRoom = null;
  stopPlayers = null;
  stopGame = null;
  stopHand = null;
}
function setBusy(value) {
  busy = value;
  const create = $("#createRoom");
  const join = $("#joinRoom");
  if (create) create.disabled = value;
  if (join) join.disabled = value;
}

async function ensureUser() {
  if (!auth.currentUser) await signInAnonymously(auth);
  if (!auth.currentUser) throw new Error("A Firebase-bejelentkezés nem fejeződött be.");
  return auth.currentUser;
}

export async function openOnlineLobby() {
  cleanup();
  busy = false;
  show('<h2>Online játék</h2><p class="muted">Kapcsolódás a Coup szerveréhez…</p>');
  try {
    await ensureUser();
    show(`<h2>Online játék</h2>
      <label for="onlineName">Játékosnév</label><input id="onlineName" class="field" maxlength="20" autocomplete="nickname" placeholder="A neved">
      <div class="row"><button class="primary" id="createRoom">Új szoba létrehozása</button></div>
      <label for="roomCode">Csatlakozás szobakóddal</label><input id="roomCode" class="field" inputmode="numeric" maxlength="6" placeholder="6 jegyű kód">
      <button class="secondary" id="joinRoom">Csatlakozás</button>
      <p class="muted" id="onlineStatus">Biztonságos névtelen Firebase-kapcsolat létrejött.</p>`);
    $("#createRoom").onclick = createRoom;
    $("#joinRoom").onclick = joinRoom;
    $("#roomCode").addEventListener("input", event => {
      event.target.value = event.target.value.replace(/\D/g, "").slice(0, 6);
    });
  } catch (error) {
    show('<h2>Nem sikerült kapcsolódni</h2><p class="muted">' + escapeHtml(error.code || error.message) + '</p><button class="secondary" id="retry">Újrapróbálom</button>');
    $("#retry").onclick = openOnlineLobby;
  }
}

async function createRoom() {
  if (busy) return;
  const name = safeName($("#onlineName")?.value);
  if (!name) return alert("Add meg a játékosneved!");
  setBusy(true);
  const status = $("#onlineStatus");
  if (status) status.textContent = "Szoba létrehozása…";
  try {
    const user = await ensureUser();
    let roomCode = null;
    let roomRef = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = code();
      const candidateRef = doc(db, "coupRooms", candidate);
      const existing = await getDoc(candidateRef);
      if (!existing.exists()) {
        roomCode = candidate;
        roomRef = candidateRef;
        break;
      }
    }
    if (!roomRef) throw new Error("Nem sikerült szabad szobakódot találni. Próbáld újra.");
    await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(roomRef);
      if (snapshot.exists()) throw new Error("A szobakód időközben foglalt lett. Próbáld újra.");
      transaction.set(roomRef, {
        hostUid: user.uid,
        status: "waiting",
        createdAt: serverTimestamp(),
        maxPlayers: 6,
        playerCount: 1
      });
      transaction.set(doc(db, "coupRooms", roomCode, "players", user.uid), {
        uid: user.uid,
        name,
        host: true,
        joinedAt: serverTimestamp()
      });
    });
    watchRoom(roomCode, user.uid);
  } catch (error) {
    if (status?.isConnected) status.textContent = "Hiba: " + (error.code || error.message);
    setBusy(false);
  }
}

async function joinRoom() {
  if (busy) return;
  const name = safeName($("#onlineName")?.value);
  const roomCode = ($("#roomCode")?.value || "").trim();
  if (!name) return alert("Add meg a játékosneved!");
  if (!/^\d{6}$/.test(roomCode)) return alert("A szobakód 6 számjegyből áll.");
  setBusy(true);
  const status = $("#onlineStatus");
  if (status) status.textContent = "Csatlakozás…";
  try {
    const user = await ensureUser();
    const roomRef = doc(db, "coupRooms", roomCode);
    const playerRef = doc(db, "coupRooms", roomCode, "players", user.uid);
    await runTransaction(db, async transaction => {
      const roomSnapshot = await transaction.get(roomRef);
      if (!roomSnapshot.exists() || roomSnapshot.data().status !== "waiting") {
        throw new Error("A szoba nem található, vagy már elindult.");
      }
      const room = roomSnapshot.data();
      if (room.playerCount >= Math.min(6, room.maxPlayers || 6)) throw new Error("A szoba megtelt.");
      const existingPlayer = await transaction.get(playerRef);
      if (existingPlayer.exists()) throw new Error("Már csatlakoztál ehhez a szobához.");
      transaction.set(playerRef, {
        uid: user.uid,
        name,
        host: false,
        joinedAt: serverTimestamp()
      });
      transaction.update(roomRef, { playerCount: room.playerCount + 1 });
    });
    watchRoom(roomCode, user.uid);
  } catch (error) {
    if (status?.isConnected) status.textContent = "Hiba: " + (error.code || error.message);
    setBusy(false);
  }
}

function watchRoom(roomCode, uid) {
  cleanup();
  const currentSession = sessionId;
  const roomRef = doc(db, "coupRooms", roomCode);
  const playersRef = collection(db, "coupRooms", roomCode, "players");
  let latestRoom = null;
  let latestPlayers = [];

  const renderLobby = () => {
    if (currentSession !== sessionId || !latestRoom) return;
    const isHost = latestRoom.hostUid === uid;
    const maximum = Math.min(6, latestRoom.maxPlayers || 6);
    show(`<h2>Online szoba</h2>
      <div class="tag">SZOBAKÓD</div><div class="room-code">${roomCode}</div>
      <button class="secondary" id="copyCode">Kód másolása</button>
      <h3>Játékosok (${latestPlayers.length}/${maximum})</h3>
      <div class="lobby-players">${latestPlayers.map(player => `<div class="lobby-player">${escapeHtml(player.name)} ${player.host ? "· házigazda" : ""}</div>`).join("")}</div>
      <p class="muted">${latestRoom.status === "waiting" ? "Várakozás további játékosokra. A szoba másik eszközről is elérhető." : "A szoba állapota: " + escapeHtml(latestRoom.status)}</p>
      ${isHost && latestPlayers.length >= 2 && latestRoom.status === "waiting" ? '<button class="primary" id="startOnline">Parti indítása</button>' : ""}
      <button class="secondary" id="leaveRoom">${isHost ? "Szoba bezárása" : "Kilépés a szobából"}</button>
      <p class="muted">${latestRoom.status === "waiting" ? "A házigazda legalább két játékossal indíthatja a partit." : "A játék elindult."}</p>`);
    $("#startOnline")?.addEventListener("click", () => startOnlineGame(roomCode, uid, latestPlayers));
    $("#copyCode").onclick = async () => {
      try {
        await navigator.clipboard.writeText(roomCode);
        $("#copyCode").textContent = "Kimásolva ✓";
      } catch {
        alert("Szobakód: " + roomCode);
      }
    };
    $("#leaveRoom").onclick = () => leaveRoom(roomRef, roomCode, uid, isHost);
  };

  stopRoom = onSnapshot(roomRef, snapshot => {
    if (currentSession !== sessionId) return;
    if (!snapshot.exists()) {
      cleanup();
      show("<h2>A szoba megszűnt</h2><p class='muted'>A házigazda bezárta a szobát, vagy a szoba már nem érhető el.</p>");
      return;
    }
    latestRoom = snapshot.data();
    if (latestRoom.status === "playing" && latestRoom.gameId) { watchOnlineGame(roomCode, uid, latestRoom.gameId); return; }
    renderLobby();
  }, error => handleListenerError(currentSession, "Kapcsolati hiba", error));

  stopPlayers = onSnapshot(playersRef, snapshot => {
    if (currentSession !== sessionId) return;
    latestPlayers = snapshot.docs.map(item => item.data())
      .sort((a, b) => Number(Boolean(b.host)) - Number(Boolean(a.host)) || String(a.name).localeCompare(String(b.name), "hu"));
    renderLobby();
  }, error => handleListenerError(currentSession, "Adatbázis-hiba", error));
}

async function startOnlineGame(roomCode, hostUid, players) {
  const button = $("#startOnline");
  if (!button || button.disabled) return;
  if (players.length < 2 || players.length > 6) return alert("2–6 játékos szükséges.");
  button.disabled = true; button.textContent = "Osztás…";
  try {
    const roomRef = doc(db, "coupRooms", roomCode);
    const gameId = crypto.randomUUID();
    const deck = createDeck();
    const hands = deal(deck, players.length);
    const roster = players.map(player => ({ uid: player.uid, name: safeName(player.name) }));
    const handsByUid = Object.fromEntries(roster.map((player, index) => [player.uid, hands[index]]));
    const state = createOnlineState(roster, deck, hands, hostUid, gameId);
    await runTransaction(db, async transaction => {
      const room = await transaction.get(roomRef);
      if (!room.exists() || room.data().hostUid !== hostUid || room.data().status !== "waiting") throw new Error("A szoba már nem indítható.");
      transaction.update(roomRef, { status: "playing", gameId });
      transaction.set(doc(db, "coupRooms", roomCode, "games", gameId), { public: publicOnlineState(state), createdAt: serverTimestamp() });
      transaction.set(doc(db, "coupRooms", roomCode, "hostState", hostUid), { gameId, deck });
      roster.forEach(player => transaction.set(doc(db, "coupRooms", roomCode, "hands", player.uid), { cards: privateOnlineHand(handsByUid, player.uid) }));
    });
  } catch (error) { alert("Nem sikerült elindítani a partit: " + (error.code || error.message)); if (button.isConnected) { button.disabled = false; button.textContent = "Parti indítása"; } }
}

function watchOnlineGame(roomCode, uid, gameId) {
  if (stopGame) return;
  const gameRef = doc(db, "coupRooms", roomCode, "games", gameId);
  const handRef = doc(db, "coupRooms", roomCode, "hands", uid);
  let state = null; let hand = null;
  const render = () => {
    if (!state || !hand) return;
    const me = state.players.find(player => player.uid === uid);
    if (!me) return;
    const labels = { duke: "Herceg", assassin: "Bérgyilkos", captain: "Kapitány", ambassador: "Követ", contessa: "Grófnő" };
    show("<div class=\"online-game\"><div class=\"tag\">COUP · ONLINE PARTI</div><h2>A hatalom játéka</h2><p class=\"muted\">Szoba: " + roomCode + " · " + state.turnNumber + ". kör</p><div class=\"lobby-players\">" + state.players.map(player => "<div class=\"lobby-player\"><b>" + escapeHtml(player.name) + "</b> · ◈ " + player.coins + " · " + player.influenceCount + " befolyás" + (player.eliminated ? " · kiesett" : "") + (player.uid === state.turnUid ? " · AKTÍV" : "") + "</div>").join("") + "</div><h3>A te befolyáslapjaid</h3><div class=\"role-guide\">" + hand.cards.map(card => card ? "<div class=\"role-guide-card\"><img src=\"./assets/roles/" + card + ".svg\" alt=\"\"><b>" + labels[card] + "</b></div>" : "<div class=\"role-guide-card\">Felfedett lap</div>").join("") + "</div><p class=\"muted\">" + (state.status === "finished" ? "A játék véget ért." : state.turnUid === uid ? "Te következel." : "Másik játékos köre – várakozás.") + "</p><button class=\"secondary\" id=\"onlineLeave\">Vissza a főmenübe</button></div>");
    $("#onlineLeave").onclick = () => { cleanup(); close(); };
  };
  stopGame = onSnapshot(gameRef, snapshot => { if (!snapshot.exists()) return handleListenerError(sessionId, "Játékhiba", new Error("A játékállapot nem található.")); state = snapshot.data().public; render(); }, error => handleListenerError(sessionId, "Játék-kapcsolati hiba", error));
  stopHand = onSnapshot(handRef, snapshot => { if (!snapshot.exists()) return handleListenerError(sessionId, "Privát lap hiba", new Error("A privát lapjaid nem találhatók.")); hand = snapshot.data(); render(); }, error => handleListenerError(sessionId, "Privát lap hiba", error));
}

async function leaveRoom(roomRef, roomCode, uid, isHost) {
  const button = $("#leaveRoom");
  if (!button || button.disabled) return;
  button.disabled = true;
  button.textContent = "Kilépés…";
  try {
    if (isHost) {
      await deleteDoc(roomRef);
    } else {
      await runTransaction(db, async transaction => {
        const latestRoom = await transaction.get(roomRef);
        const playerRef = doc(db, "coupRooms", roomCode, "players", uid);
        const latestPlayer = await transaction.get(playerRef);
        if (!latestRoom.exists() || !latestPlayer.exists()) return;
        if (latestRoom.data().status !== "waiting") {
          throw new Error("A már elindult játékból itt nem lehet kilépni.");
        }
        transaction.delete(playerRef);
        transaction.update(roomRef, {
          playerCount: Math.max(1, latestRoom.data().playerCount - 1)
        });
      });
    }
    cleanup();
    close();
  } catch (error) {
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = isHost ? "Szoba bezárása" : "Kilépés a szobából";
    }
    alert("Nem sikerült kilépni: " + (error.code || error.message));
  }
}

function handleListenerError(currentSession, heading, error) {
  if (currentSession !== sessionId) return;
  cleanup();
  show("<h2>" + heading + "</h2><p>" + escapeHtml(error.code || error.message) + "</p><button class='secondary' id='retryOnline'>Vissza</button>");
  $("#retryOnline").onclick = openOnlineLobby;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}
