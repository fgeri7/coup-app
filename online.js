import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyBX_qyGCvewxA6BioPDqsOp5jjQxBxnFZg",
  authDomain: "coup-game-490ba.firebaseapp.com",
  projectId: "coup-game-490ba",
  storageBucket: "coup-game-490ba.firebasestorage.app",
  messagingSenderId: "589803764675",
  appId: "1:589803764675:web:682dc5ea0faf3555e2db76",
  measurementId: "G-GR3V1W05QD"
};
const auth = getAuth(initializeApp(firebaseConfig));
const $ = selector => document.querySelector(selector);
const roles = { duke: "Herceg", assassin: "Bérgyilkos", captain: "Kapitány", ambassador: "Követ", contessa: "Grófnő" };
const actions = [
  ["income","Jövedelem","+1 érme · nem blokkolható"],
  ["aid","Külföldi segély","+2 érme · Herceggel blokkolható"],
  ["tax","Adószedés","+3 érme · Herceg állítás"],
  ["steal","Lopás","Legfeljebb 2 érme · Kapitány állítás"],
  ["exchange","Követi csere","Lapcsere · Követ állítás"],
  ["assassinate","Merénylet","3 érme · Bérgyilkos állítás"],
  ["coup","Puccs","7 érme · nem blokkolható"]
];
let roomCode = null, user = null, snapshot = null, pollHandle = null, reconnectHandle = null, liveSocket = null, busy = false, session = 0, choosing = false;
let apiBase = localStorage.getItem("coupWorkerUrl") || "";

const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[c]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function show(html) {
  $("#modalBody").innerHTML = html;
  if (!$("#modal").open) $("#modal").showModal();
}
function close() { if ($("#modal").open) $("#modal").close(); }
function stopPolling() { session++; if (pollHandle) clearTimeout(pollHandle); if (reconnectHandle) clearTimeout(reconnectHandle); pollHandle = null; reconnectHandle = null; if (liveSocket) { liveSocket.onclose = null; liveSocket.close(); } liveSocket = null; }
function endpoint(path) { return apiBase.replace(/\/$/, "") + "/" + roomCode + path; }
async function ensureUser() {
  if (!auth.currentUser) await signInAnonymously(auth);
  user = auth.currentUser;
  if (!user) throw new Error("A Firebase-bejelentkezés nem sikerült.");
  return user;
}
async function request(path, method = "GET", body = null) {
  if (!apiBase) throw new Error("Előbb add meg a Cloudflare Worker URL-címét.");
  const token = await user.getIdToken();
  const response = await fetch(endpoint(path), {
    method, headers: { authorization: "Bearer " + token, ...(body ? { "content-type":"application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Szerverhiba (" + response.status + ").");
  return result;
}
function statusError(error) {
  const message = esc(error?.message || error);
  show('<div class="online-shell"><div class="tag">KAPCSOLATI HIBA</div><h2>Nem sikerült végrehajtani</h2><p class="muted">' + message + '</p><button class="secondary" id="backOnline">Vissza</button></div>');
  $("#backOnline").onclick = openOnlineLobby;
}
function lobbyMarkup() {
  return `<div class="online-shell"><div class="tag">COUP · ONLINE</div><h2>Hívd össze a társaságot</h2>
    <p class="muted">Mindenki a saját telefonján játszik. A lapjaid titkosak maradnak.</p>
    <label for="workerUrl">Online szerver címe</label>
    <input id="workerUrl" class="field" type="url" placeholder="https://coup-online-api....workers.dev" value="${esc(apiBase)}">
    <p class="muted tiny">A Cloudflare Worker telepítése után ide másold a kapott workers.dev címet. A cím ezen az eszközön mentésre kerül.</p>
    <label for="onlineName">Játékosnév</label><input id="onlineName" class="field" maxlength="20" autocomplete="nickname" placeholder="A neved">
    <div class="row"><button class="primary" id="createRoom">Új szoba létrehozása</button></div>
    <label for="roomCodeInput">Csatlakozás / visszatérés szobakóddal</label><input id="roomCodeInput" class="field" inputmode="numeric" maxlength="6" placeholder="6 jegyű kód" value="${esc(localStorage.getItem("coupLastRoom") || "")}">
    <button class="secondary" id="joinRoom">Csatlakozás</button>
    <p class="muted" id="onlineStatus">Biztonságos Firebase-bejelentkezés szükséges.</p></div>`;
}
export async function openOnlineLobby() {
  stopPolling(); roomCode = null; snapshot = null; busy = false;
  try { await ensureUser(); show(lobbyMarkup()); }
  catch (error) { statusError(error); return; }
  $("#workerUrl").addEventListener("change", event => {
    apiBase = event.target.value.trim().replace(/\/$/, "");
    localStorage.setItem("coupWorkerUrl", apiBase);
  });
  $("#createRoom").onclick = () => createRoom();
  $("#joinRoom").onclick = () => joinRoom();
}
async function createRoom() {
  if (busy) return;
  busy = true;
  try {
    apiBase = $("#workerUrl").value.trim().replace(/\/$/, "");
    if (!/^https:\/\//.test(apiBase)) throw new Error("Érvényes HTTPS Worker URL-t adj meg.");
    localStorage.setItem("coupWorkerUrl", apiBase);
    const name = $("#onlineName").value.trim();
    if (!name) throw new Error("Add meg a játékosneved.");
    for (let attempt=0; attempt<12; attempt++) {
      roomCode = String(Math.floor(100000 + Math.random()*900000));
      try { await request("/create","POST",{ name }); break; }
      catch (error) { if (!/foglalt/i.test(error.message) || attempt===11) throw error; }
    }
    await watchRoom();
  } catch (error) { busy=false; $("#onlineStatus").textContent=error.message; }
}
async function joinRoom() {
  if (busy) return;
  busy = true;
  try {
    apiBase = $("#workerUrl").value.trim().replace(/\/$/, "");
    if (!/^https:\/\//.test(apiBase)) throw new Error("Érvényes HTTPS Worker URL-t adj meg.");
    localStorage.setItem("coupWorkerUrl", apiBase);
    const name = $("#onlineName").value.trim();
    const code = $("#roomCodeInput").value.trim();
    if (!name) throw new Error("Add meg a játékosneved.");
    if (!/^\d{6}$/.test(code)) throw new Error("A szobakód 6 számjegyből áll.");
    roomCode = code;
    await request("/join","POST",{ name });
    await watchRoom();
  } catch (error) { busy=false; $("#onlineStatus").textContent=error.message; }
}
async function watchRoom() {
  localStorage.setItem("coupLastRoom", roomCode);
  const current = ++session;
  const fallbackPoll = async () => {
    if (current !== session || !roomCode) return;
    if (!liveSocket || liveSocket.readyState !== WebSocket.OPEN) {
      try {
        snapshot = await request("/state");
        if (!choosing) render();
      } catch (error) { if (current === session) statusError(error); return; }
    }
    pollHandle = setTimeout(fallbackPoll, 20000);
  };
  const connect = async () => {
    if (current !== session || !roomCode) return;
    try {
      const token = await user.getIdToken();
      const wsUrl = apiBase.replace(/^https:/, "wss:").replace(/^http:/, "ws:") + "/" + roomCode + "/ws";
      const socket = new WebSocket(wsUrl);
      liveSocket = socket;
      socket.onopen = () => {
        if (current !== session) return socket.close();
        if (pollHandle) clearTimeout(pollHandle);
        pollHandle = null;
        socket.send(JSON.stringify({ type: "auth", token }));
      };
      socket.onmessage = event => {
        if (current !== session) return;
        try {
          const message = JSON.parse(event.data);
          if (message.error) throw new Error(message.error);
          if (message.closed) { stopPolling(); statusError("A szoba megszűnt."); return; }
          snapshot = message;
          if (!choosing) render();
        } catch (error) { if (current === session) statusError(error); }
      };
      socket.onclose = () => {
        if (current !== session) return;
        liveSocket = null;
        if (!pollHandle) fallbackPoll();
        if (!reconnectHandle) reconnectHandle = setTimeout(() => { reconnectHandle = null; connect(); }, 3000);
      };
      socket.onerror = () => socket.close();
    } catch {
      if (current === session && !pollHandle) fallbackPoll();
      if (current === session && !reconnectHandle) reconnectHandle = setTimeout(() => { reconnectHandle = null; connect(); }, 5000);
    }
  };
  await fallbackPoll();
  connect();
}
function playerCard(player, state, hand) {
  const active = player.uid === state?.turnUid;
  const own = player.uid === user.uid;
  const face = own && hand ? hand.map(card => card ? '<img src="./assets/roles/'+card+'.svg" alt="'+roles[card]+'">' : '<span class="card lost">Felfedve</span>').join("") :
    Array.from({length:player.influenceCount},()=>'<span class="card-back"><img src="./assets/card-back.svg" alt="Titkos lap"></span>').join("");
  return '<article class="online-player '+(active?'active ':'')+(player.eliminated?'dead':'')+'"><div class="player-heading"><strong>'+esc(player.name)+(own?' · Te':'')+'</strong><span class="player-state">'+(player.eliminated?'KIESETT':active?'KÖVETKEZIK':'JÁTÉKBAN')+'</span></div><div class="online-stats"><span>◈ '+player.coins+'</span><span>✦ '+player.influenceCount+' befolyás</span></div><div class="online-mini-hand">'+face+'</div></article>';
}
function actionButtons(state) {
  const me = state.players.find(p=>p.uid===user.uid);
  if (!me || state.status!=="playing" || state.turnUid!==user.uid || state.pending) return "";
  const available = actions.filter(([id]) => me.coins>=({assassinate:3,coup:7}[id]||0) && (me.coins<10 || id==="coup"));
  return '<div class="online-actions">'+available.map(([id,label,desc])=>'<button class="online-action" data-action="'+id+'"><b>'+label+'</b><small>'+desc+'</small></button>').join("")+'</div>';
}
function chooseTarget(action) {
  choosing = true;
  const state=snapshot.public;
  const targets=state.players.filter(p=>p.uid!==user.uid&&!p.eliminated);
  if (!["steal","assassinate","coup"].includes(action)) return submitAction(action,null);
  show('<div class="online-shell"><div class="tag">CÉLPONT</div><h2>Kit választasz?</h2><div class="online-actions">'+targets.map(p=>'<button class="online-action" data-target="'+p.uid+'"><b>'+esc(p.name)+'</b><small>◈ '+p.coins+' érme · '+p.influenceCount+' befolyás</small></button>').join("")+'</div><button class="secondary" id="cancelAction">Mégse</button></div>');
  $("#cancelAction").onclick=()=>{choosing=false;render()};
  document.querySelectorAll("[data-target]").forEach(button=>button.onclick=()=>submitAction(action,button.dataset.target));
}
async function submitAction(action,targetUid) {
  choosing = false;
  try {
    await request("/action","POST",{protocol:1,gameId:snapshot.public.gameId,actorUid:user.uid,baseRevision:snapshot.public.revision,action,targetUid,payload:null});
    await refreshNow();
  } catch(error) { alert(error.message); }
}
async function sendResponse(kind, extra={}) {
  choosing = false;
  try {
    await request("/respond","POST",{protocol:1,gameId:snapshot.public.gameId,actorUid:user.uid,baseRevision:snapshot.public.revision,kind,...extra});
    await refreshNow();
  } catch(error) { alert(error.message); }
}
function selectOwnCard(kind) {
  choosing = true;
  const active=(snapshot.hand||[]).map((card,index)=>({card,index})).filter(x=>x.card);
  show('<div class="online-shell"><div class="tag">TITKOS VÁLASZTÁS</div><h2>Válassz egy lapot</h2><div class="role-guide">'+active.map(({card,index})=>'<button class="role-guide-card" data-card="'+index+'"><img src="./assets/roles/'+card+'.svg" alt=""><b>'+roles[card]+'</b></button>').join("")+'</div><button class="secondary" id="cancelChoice">Mégse</button></div>');
  $("#cancelChoice").onclick=()=>{choosing=false;render()};
  document.querySelectorAll("[data-card]").forEach(button=>button.onclick=()=>sendResponse(kind,{cardIndex:Number(button.dataset.card)}));
}
function reactionMarkup(state) {
  const p=state.pending;
  if (!p) return "";
  const queue=snapshot.responseQueue||[];
  if (p.phase==="target-loss" && p.targetUid===user.uid) {
    return '<div class="reaction-panel"><div class="tag">BEFOLYÁSVESZTÉS</div><h3>Válaszd ki, melyik lapodat feded fel</h3><button class="primary" id="loseInfluence">Lap kiválasztása</button></div>';
  }
  if (p.phase==="exchange-select" && p.actorUid===user.uid) {
    const options=snapshot.exchangeOptions||[];
    return '<div class="reaction-panel"><div class="tag">KÖVETI CSERE</div><h3>Válaszd ki a megtartandó lapjaidat</h3><div class="role-guide">'+options.map((card,index)=>'<button class="role-guide-card exchange-choice" data-keep="'+index+'"><img src="./assets/roles/'+card+'.svg" alt=""><b>'+roles[card]+'</b></button>').join("")+'</div><p class="muted">Pontosan '+state.players.find(x=>x.uid===user.uid).influenceCount+' lapot tarts meg.</p><button class="primary" id="confirmExchange" disabled>Csere véglegesítése</button></div>';
  }
  if (!queue.length || queue[0]!==user.uid) return '<div class="reaction-panel"><div class="tag">FOLYAMATBAN</div><h3>'+esc(state.players.find(x=>x.uid===queue[0])?.name||"A játékosok")+' válaszára várunk</h3><p class="muted">A reakciók sorrendben érkeznek. A játékállapot automatikusan frissül.</p></div>';
  const canChallenge=p.phase==="responses"&&p.claim || p.phase==="block-challenge";
  const canBlock=(p.phase==="responses"&&p.action==="aid")||(p.phase==="block-response"&&p.targetUid===user.uid);
  const rolesAvailable=p.action==="aid"?["duke"]:p.action==="steal"?["captain","ambassador"]:p.action==="assassinate"?["contessa"]:[];
  return '<div class="reaction-panel"><div class="tag">A TE VÁLASZOD</div><h3>'+(p.phase==="block-challenge"?"Megkérdőjelezed a blokkolást?":p.phase==="block-response"?"Blokkolod az akciót?":"Reagálsz az akcióra?")+'</h3><p class="muted">'+esc(state.players.find(x=>x.uid===p.actorUid)?.name)+' · '+esc(p.action)+'</p><div class="row">'+(canChallenge?'<button class="danger" id="challenge">Kihívás</button>':'')+(canBlock?rolesAvailable.map(role=>'<button class="danger" data-block="'+role+'">'+roles[role]+' · blokkolás</button>').join(""):'')+'<button class="secondary" id="pass">Elfogadom / Tovább</button></div></div>';
}
function render() {
  if (!snapshot) return;
  if (snapshot.status==="waiting") {
    const players=snapshot.players||[];
    show('<div class="online-shell"><div class="tag">ONLINE LOBBY</div><h2>Szoba meghívó</h2><div class="room-code">'+roomCode+'</div><button class="secondary" id="copyRoom">Kód másolása</button><div class="lobby-players">'+players.map(p=>'<div class="lobby-player">'+esc(p.name)+(p.uid===snapshot.hostUid?' · házigazda':'')+'</div>').join("")+'</div><p class="muted">'+players.length+'/6 játékos · legalább 2 fő szükséges</p>'+(snapshot.isHost&&players.length>=2?'<button class="primary" id="startGame">Parti indítása</button>':'<p class="muted">Várakozás a házigazdára…</p>')+'<button class="secondary" id="leaveRoom">Kilépés</button></div>');
    $("#copyRoom").onclick=()=>navigator.clipboard.writeText(roomCode).then(()=>$("#copyRoom").textContent="Kimásolva ✓").catch(()=>alert(roomCode));
    $("#startGame")?.addEventListener("click",async()=>{try{await request("/start","POST",{});await refreshNow()}catch(e){alert(e.message)}});
    $("#leaveRoom").onclick=async()=>{try{await request("/leave","POST",{});stopPolling();close()}catch(e){alert(e.message)}};
    return;
  }
  const state=snapshot.public;
  if (!state) return;
  const me=state.players.find(p=>p.uid===user.uid);
  const winner=state.players.find(p=>p.uid===state.winnerUid);
  const cards=(snapshot.hand||[]).map(card=>card?'<div class="online-private-card"><img src="./assets/roles/'+card+'.svg" alt="'+roles[card]+'"><b>'+roles[card]+'</b></div>':'<div class="online-private-card lost">FELFEDVE</div>').join("");
  show('<div class="online-shell table-shell"><div class="table-top"><div><div class="tag">COUP · ONLINE PARTI</div><h2>Az uralomért folyik a harc</h2><p class="muted">Szoba '+roomCode+' · '+state.turnNumber+'. kör · '+state.deckCount+' lap a pakliban</p></div><span class="live-dot">ÉLŐ</span></div><div class="online-players">'+state.players.map(p=>playerCard(p,state,snapshot.hand)).join("")+'</div><section class="private-hand"><div class="tag">A TE TITKOS BEFOLYÁSLAPJAID</div><div class="online-private-cards">'+cards+'</div></section>'+(state.status==="finished"?'<section class="winner-panel"><div class="tag">A PARTI VÉGET ÉRT</div><h2>🏆 '+esc(winner?.name||"Győztes")+' győzött!</h2><p>Gratulálunk a győzelemhez.</p><button class="primary" id="backHome">Vissza a főmenübe</button></section>':(state.turnUid===user.uid&&!state.pending?'<div class="turn-banner">TE KÖVETKEZEL</div>':'')+actionButtons(state)+reactionMarkup(state))+'<button class="secondary leave-game" id="backHome">Vissza a főmenübe</button></div>');
  $("#backHome").onclick=()=>{stopPolling();close()};
  document.querySelectorAll("[data-action]").forEach(button=>button.onclick=()=>chooseTarget(button.dataset.action));
  $("#loseInfluence")?.addEventListener("click",()=>selectOwnCard("lose"));
  $("#challenge")?.addEventListener("click",()=>selectOwnCard(snapshot.public.pending.phase==="block-challenge"?"challenge-block":"challenge"));
  $("#pass")?.addEventListener("click",()=>sendResponse("pass"));
  document.querySelectorAll("[data-block]").forEach(button=>button.onclick=()=>sendResponse("block",{role:button.dataset.block}));
  if ($("#confirmExchange")) {
    const selected=new Set();
    document.querySelectorAll("[data-keep]").forEach(button=>button.onclick=()=>{
      const index=Number(button.dataset.keep);
      if(selected.has(index)){selected.delete(index);button.classList.remove("chosen")}else if(selected.size<me.influenceCount){selected.add(index);button.classList.add("chosen")}
      $("#confirmExchange").disabled=selected.size!==me.influenceCount;
    });
    $("#confirmExchange").onclick=()=>sendResponse("exchange",{selectedIndexes:[...selected]});
  }
}
async function refreshNow() { if(!roomCode)return; choosing=false; snapshot=await request("/state"); render(); }
export function cleanupOnline() { stopPolling(); roomCode=null; snapshot=null; }
