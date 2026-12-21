import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, onSnapshot, runTransaction, serverTimestamp, deleteDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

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
const $ = s => document.querySelector(s);
let stopRoom = null, stopPlayers = null;

function show(html) {
  $("#modalBody").innerHTML = html;
  $("#modal").showModal();
}
function close() { if ($("#modal").open) $("#modal").close(); }
function code() { return String(Math.floor(100000 + Math.random() * 900000)); }
function safeName(value) { return value.trim().replace(/[<>]/g, "").slice(0, 20); }
function cleanup() { stopRoom?.(); stopPlayers?.(); stopRoom = stopPlayers = null; }

async function ensureUser() {
  if (!auth.currentUser) await signInAnonymously(auth);
  return auth.currentUser;
}

export async function openOnlineLobby() {
  cleanup();
  show('<h2>Online játék</h2><p class="muted">Kapcsolódás a Coup szerveréhez…</p>');
  try {
    await ensureUser();
    show(`<h2>Online játék</h2>
      <label>Játékosnév</label><input id="onlineName" class="field" maxlength="20" placeholder="A neved">
      <div class="row"><button class="primary" id="createRoom">Új szoba létrehozása</button></div>
      <label>Csatlakozás szobakóddal</label><input id="roomCode" class="field" inputmode="numeric" maxlength="6" placeholder="6 jegyű kód">
      <button class="secondary" id="joinRoom">Csatlakozás</button>
      <p class="muted" id="onlineStatus">Névtelen Firebase-bejelentkezés sikeres.</p>`);
    $("#createRoom").onclick = () => createRoom();
    $("#joinRoom").onclick = () => joinRoom();
  } catch (e) {
    show('<h2>Nem sikerült kapcsolódni</h2><p class="muted">' + (e.code || e.message) + '</p><button class="secondary" id="retry">Újrapróbálom</button>');
    $("#retry").onclick = openOnlineLobby;
  }
}

async function createRoom() {
  const name = safeName($("#onlineName").value);
  if (!name) return alert("Add meg a játékosneved!");
  const user = await ensureUser();
  const status = $("#onlineStatus");
  status.textContent = "Szoba létrehozása…";
  try {
    let roomCode, roomRef;
    for (let attempt=0; attempt<8; attempt++) {
      roomCode = code(); roomRef = doc(db, "coupRooms", roomCode);
      const exists = await getDoc(roomRef);
      if (!exists.exists()) break;
      roomRef = null;
    }
    if (!roomRef) throw new Error("Nem sikerült egyedi szobakódot létrehozni. Próbáld újra.");
    await runTransaction(db, async tx => {
      const snap = await tx.get(roomRef);
      if (snap.exists()) throw new Error("A szobakód időközben foglalt lett.");
      tx.set(roomRef, { hostUid:user.uid, status:"waiting", createdAt:serverTimestamp(), maxPlayers:6, playerCount:1 });
      tx.set(doc(db, "coupRooms", roomCode, "players", user.uid), { uid:user.uid, name, host:true, joinedAt:serverTimestamp() });
    });
    watchRoom(roomCode, user.uid);
  } catch(e) { status.textContent = "Hiba: " + (e.code || e.message); }
}

async function joinRoom() {
  const name = safeName($("#onlineName").value);
  const roomCode = $("#roomCode").value.trim();
  if (!name) return alert("Add meg a játékosneved!");
  if (!/^\d{6}$/.test(roomCode)) return alert("A szobakód 6 számjegyből áll.");
  const user = await ensureUser();
  $("#onlineStatus").textContent = "Csatlakozás…";
  try {
    const roomRef = doc(db, "coupRooms", roomCode);
    const playerRef = doc(db, "coupRooms", roomCode, "players", user.uid);
    await runTransaction(db, async tx => {
      const roomSnap = await tx.get(roomRef);
      if (!roomSnap.exists() || roomSnap.data().status !== "waiting") {
        throw new Error("A szoba nem található, vagy már elindult.");
      }
      const room = roomSnap.data();
      if (room.playerCount >= Math.min(6, room.maxPlayers || 6)) throw new Error("A szoba megtelt.");
      const existingPlayer = await tx.get(playerRef);
      if (existingPlayer.exists()) throw new Error("Már csatlakoztál ehhez a szobához.");
      tx.set(playerRef, { uid:user.uid, name, host:false, joinedAt:serverTimestamp() });
      tx.update(roomRef, { playerCount:room.playerCount + 1 });
    });
    watchRoom(roomCode, user.uid);
  } catch(e) { $("#onlineStatus").textContent = "Hiba: " + (e.code || e.message); }
}

function watchRoom(roomCode, uid) {
  cleanup();
  const roomRef = doc(db, "coupRooms", roomCode);
  stopRoom = onSnapshot(roomRef, snap => {
    if (!snap.exists()) { show("<h2>A szoba megszűnt</h2>"); cleanup(); return; }
    const room = snap.data();
    stopPlayers?.();
    stopPlayers = onSnapshot(collection(db, "coupRooms", roomCode, "players"), playersSnap => {
      const players = playersSnap.docs.map(d => d.data());
      const isHost = room.hostUid === uid;
      show(`<h2>Online szoba</h2><div class="tag">SZOBAKÓD</div><div class="room-code">${roomCode}</div>
        <button class="secondary" id="copyCode">Kód másolása</button>
        <h3>Játékosok (${players.length}/6)</h3><div class="lobby-players">${players.map(p=>`<div class="lobby-player">${escapeHtml(p.name)} ${p.host?"· házigazda":""}</div>`).join("")}</div>
        <p class="muted">${room.status==="waiting"?"Várakozás további játékosokra. A szoba másik eszközről is elérhető.":"A játék állapota: "+escapeHtml(room.status)}</p>
        <button class="secondary" id="leaveRoom">${isHost?"Szoba bezárása":"Kilépés a szobából"}</button>
        <p class="muted">A szobalétrehozás és a valós idejű lobby már működik. A játékmenet szinkronizálása még nincs bekapcsolva.</p>`);
      $("#copyCode").onclick = async () => { try { await navigator.clipboard.writeText(roomCode); $("#copyCode").textContent="Kimásolva ✓"; } catch { alert("Szobakód: "+roomCode); } };
      $("#leaveRoom").onclick = async () => {
        const button = $("#leaveRoom");
        button.disabled = true;
        button.textContent = "Kilépés…";
        try {
          if (isHost) {
            await deleteDoc(roomRef);
          } else {
            await runTransaction(db, async tx => {
              const latestRoom = await tx.get(roomRef);
              const playerRef = doc(db, "coupRooms", roomCode, "players", uid);
              const latestPlayer = await tx.get(playerRef);
              if (!latestRoom.exists() || !latestPlayer.exists()) return;
              if (latestRoom.data().status !== "waiting") throw new Error("A már elindult játékból itt nem lehet kilépni.");
              tx.delete(playerRef);
              tx.update(roomRef, { playerCount: Math.max(1, latestRoom.data().playerCount - 1) });
            });
          }
          cleanup();
          close();
        } catch (error) {
          button.disabled = false;
          button.textContent = isHost ? "Szoba bezárása" : "Kilépés a szobából";
          alert("Nem sikerült kilépni: " + (error.code || error.message));
        }
      };
    }, err => show("<h2>Adatbázis-hiba</h2><p>"+escapeHtml(err.code || err.message)+"</p>"));
  }, err => show("<h2>Kapcsolati hiba</h2><p>"+escapeHtml(err.code || err.message)+"</p>"));
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
