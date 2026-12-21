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
