# Coup – A hatalom játéka

Magyar nyelvű, mobilra optimalizált, telepíthető PWA a Coup társasjátékhoz.

## Jelenlegi funkciók
- 2–6 játékos egy készüléken, pass-and-play.
- Emberi és AI-ellenfelek vegyesen (az AI-játékos neve 🤖 jellel kezdődjön); az AI akciótípus szerint választ célpontot, lopásnál a leggazdagabb, puccsnál és merényletnél a legkevesebb befolyással rendelkező élő ellenfelet részesíti előnyben.
- Magyar kezelőfelület, egyedi arany címer, öt saját illusztrált szerepkártya és külön grafikával megrajzolt titkos kártyahátlap.
- Egyedi játékosnevek, legfeljebb 20 karakterrel; önmagad nem jelölheted célpontnak.
- Pass-and-play adatvédelem: körváltáskor a következő emberi játékosnak külön meg kell erősítenie, hogy átvette a készüléket, mielőtt a saját befolyáslapjai és akciói megjelennek.
- Alap akciók: jövedelem, külföldi segély, adószedés, lopás, csere, merénylet, puccs.
- Szerepállítások és kihívások; a blokkolást bármelyik életben lévő ellenfél megkérdőjelezheti, emberi és AI-játékosokkal vegyes partiban is.
- PWA manifest és offline cache; Androidon Chrome-ból telepíthető.
- Külön tesztelhető játékmag-modul a pakli, osztás, csere, érmeküszöbök, AI-lapválasztás és akciófüggő célpontválasztás kezelésére.
- Szigorú bemenetellenőrzés a pakli, a csere és a játékosnevek kezelésénél; a tesztek a hibás adatokra és a lapok megőrzésére is kiterjednek.

## Indítás
A repository GitHub Pages szolgáltatásával publikálható:
1. Settings → Pages → Build and deployment → Source: **GitHub Actions**. A workflow nem tudja automatikusan bekapcsolni a Pages szolgáltatást a repóhoz, ezt a beállítást a tulajdonosnak kell elvégeznie.
2. A webhely: https://fgeri7.github.io/coup-app/
3. Androidon Chrome → menü → Alkalmazás telepítése.

## Online mód – jelenlegi állapot
- Firebase Anonymous Authentication és Firestore kapcsolat bekötve.
- 6 jegyű szobakód létrehozása és csatlakozás.
- Valós idejű lobby-játékoslista több eszköz között.
- A lobby férőhelyszámának tranzakciós kezelése, hogy párhuzamos csatlakozáskor se léphessék túl a 6 fős limitet.
- A várakozó szobából a vendég ténylegesen kiléphet, a házigazda pedig bezárhatja a szobát; a férőhelyszám tranzakcióban frissül.
- A tényleges játékmenet-szinkronizálás, privát befolyáslapok és host által vezérelt akciófeldolgozás még fejlesztendő; a lobby nem jelenti azt, hogy az online parti már játszható.

### Firebase beállítás
1. Authentication → Sign-in method → Anonymous legyen engedélyezve.
2. Hozz létre Cloud Firestore adatbázist.
3. Authentication → Settings → Authorized domains részen add hozzá a `fgeri7.github.io` domaint, ha még nincs a listában.
3. A repository gyökerében lévő `firestore.rules` tartalmát másold a Firebase Console → Firestore Database → Rules felületére, majd Publish. **Minden későbbi szabálymódosítás után újra közzé kell tenni a friss változatot is.**
4. A Firebase webes konfiguráció az `online.js` fájlban található. Ez kliensoldali konfiguráció, nem admin kulcs.

## Szabály-megjegyzések / korlátok
Ez egy első játszható prototípus, nem hivatalos Coup-termék. Az akciók és a blöffölés alapfolyamata implementálva van, de a teljes hivatalos szabályrendszer (minden reakcióablak, kihívóválasztás, AI-stratégia és kivétel) még nincs teljesen lefedve. A játék előtt érdemes a fizikai szabálykönyvet használni döntetlen vagy vitás helyzetekben.

## Fejlesztői ellenőrzés
- JavaScript szintaxis: `node --check --input-type=module < app.js`
- Automatizált szabálytesztek: `node --test game-core.test.mjs` (pakli, osztás, csere, akcióküszöbök, blokkolási jogosultságok, AI-lap- és célpontválasztás, hibás bemenetek és lapmegőrzés).
- A GitHub Actions a szintaxisellenőrzést, a szabályteszteket és a manifest ellenőrzését külön tesztfeladatban futtatja; a Pages publikálás ettől elkülönül.
- A helyi játék körszámlálója csak a játékosok teljes sorrendjének körbejárásakor lép a következő körre; az AI-only blokkolási helyzetek automatikusan rendeződnek.
- A böngészős játékmenet és a többeszközös online mód valós készülékes tesztelése még szükséges.
- A GitHub Actions külön ellenőrzi a JavaScript-szintaxist, a szabályteszteket és a manifestet, majd sikeres ellenőrzés után publikálja a GitHub Pages webhelyet.


## Biztonságos online backend (Cloudflare Workers + Durable Objects)

Az online mód új, szerveroldali játékmenet-API-t használ. A játékállapot, a pakli és az összes privát kéz a Durable Objectben tárolódik; a böngésző csak a saját lapjait kapja meg. A szerver minden műveletnél ellenőrzi a Firebase Anonymous Authentication ID tokent, a játékos jogosultságát és a játékállapot revízióját. A régi Firestore-játéktárolás le van tiltva a `firestore.rules` szabályban.

### Backend telepítése

1. Cloudflare-fiókban engedélyezd a Workers és Durable Objects szolgáltatást az ingyenes csomagban.
2. Telepítsd a Wrangler CLI-t: `npm install -g wrangler`.
3. A repository gyökerében futtasd: `wrangler login`, majd `wrangler deploy`.
4. A deploy végén megjelenő `https://coup-online-api.<fiók>.workers.dev` címet add meg az online lobby „Online szerver címe” mezőjében. A cím az adott böngészőn mentésre kerül.
5. Firebase Authentication → Sign-in method alatt az Anonymous provider legyen engedélyezve.

A Worker `FIREBASE_PROJECT_ID` értéke a `wrangler.toml` fájlban a meglévő `coup-game-490ba` projektre mutat. Nincs szükség Firebase Blaze csomagra, admin kulcsra vagy Firestore adatbázisra.

### Biztonsági és működési megjegyzések

- A játékállapotot kizárólag a szerver módosítja; a kliens nem küldhet tetszőleges állapotpatch-et vagy szerepkártya-értéket.
- A játékosok csak a saját privát lapjaikat és a nyilvános játékállapotot kapják meg.
- A szerver kezeli az akciókat, kihívásokat, blokkolásokat, lapvesztést, csereválasztást és a körváltást.
- WebSocket-alapú élő állapotszinkronizálás működik; a kliens kapcsolatvesztéskor automatikusan újracsatlakozik, és tartalék lekérdezést használ.
- A Durable Object a kapcsolat megszakadása után is megőrzi a partit; visszacsatlakozáskor ugyanaz a Firebase-azonosító visszaléphet a saját helyére.
- Ha egy játékos egy reakcióablakban 45 másodpercig nem válaszol, a szerver automatikusan továbbviszi a reakciósort; célpont-lapvesztésnél és csereválasztásnál biztonságos automatikus választ alkalmaz.
- A Cloudflare Worker telepítése szükséges ahhoz, hogy az online mód két külön készülékről elérhető legyen. A GitHub Pages önmagában csak a kliensoldalt szolgálja ki.
