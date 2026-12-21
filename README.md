# Coup – A hatalom játéka

Magyar nyelvű, mobilra optimalizált, telepíthető PWA a Coup társasjátékhoz.

## Jelenlegi funkciók
- 2–6 játékos egy készüléken, pass-and-play.
- Emberi és egyszerű AI-ellenfelek vegyesen (az AI-játékos neve 🤖 jellel kezdődjön).
- Magyar kezelőfelület és karakternevek.
- Alap akciók: jövedelem, külföldi segély, adószedés, lopás, csere, merénylet, puccs.
- Szerepállítások, kihívás és néhány blokkolási lehetőség.
- PWA manifest és offline cache; Androidon Chrome-ból telepíthető.

## Indítás
A repository GitHub Pages szolgáltatásával publikálható:
1. Settings → Pages → Build and deployment → GitHub Actions (vagy Deploy from a branch / main / root).
2. A webhely: https://fgeri7.github.io/coup-app/
3. Androidon Chrome → menü → Alkalmazás telepítése.

## Online többeszközös mód
Az online szoba UI jelenleg tájékoztató jellegű; valós idejű többeszközös játékmenet még nincs implementálva. Ehhez Firebase Authentication (Anonymous) és Cloud Firestore szükséges, továbbá egy host-authoritative játékmenet és szigorúbb Firestore szabályok. A Firebase projektet nem állítottam be automatikusan, és nem tettem közzé biztonsági kulcsot.

## Szabály-megjegyzések / korlátok
Ez egy első játszható prototípus, nem hivatalos Coup-termék. Az akciók és a blöffölés alapfolyamata implementálva van, de a teljes hivatalos szabályrendszer (minden reakcióablak, kihívóválasztás, AI-stratégia és kivétel) még nincs teljesen lefedve. A játék előtt érdemes a fizikai szabálykönyvet használni döntetlen vagy vitás helyzetekben.

## Fejlesztői ellenőrzés
- JavaScript szintaxis: `node --check app.js`
- A böngészős játékmenet tesztelése még szükséges valódi készüléken.
