# Lumen – New Tab & Browser Lock (extensie Chrome)

Pagină de tab nou în stilul „dashboard” (ceas mare, salut, obiectivul zilei, citat, task-uri,
link-uri, timer de focus, vreme, fundal foto care se schimbă zilnic) **plus blocarea browserului
cu parolă**, la fel ca atunci când dai lock la PC.

## Instalare (2 minute)

1. Descarcă folderul `browser-lock-extension` pe calculator.
2. În Chrome deschide `chrome://extensions`.
3. Activează **Developer mode** (dreapta sus).
4. Apasă **Load unpacked** și alege folderul `browser-lock-extension`.
5. Se deschide un tab nou cu Setările – **alege o parolă**. Gata.

Recomandat: în `chrome://extensions` → Lumen → **Details** → activează **Allow in Incognito**,
ca să poată închide ferestrele Incognito cât timp browserul e blocat.

## Cum blochezi

- **Alt + Shift + L** (poți schimba scurtătura în `chrome://extensions/shortcuts`)
- click pe iconița cu lacăt din bara de extensii (pune-o „pin”)
- butonul **Blochează** din dreapta sus pe tab-ul nou
- automat: la **fiecare pornire** a browserului, când blochezi Windows-ul (**Win + L**),
  după X minute de inactivitate (opțional), când închizi ultima fereastră

Când e blocat, toate tab-urile arată ecranul de blocare. După parola corectă, fiecare tab
revine exact la pagina pe care era.

## Securitate

- Parola nu e salvată în clar: se păstrează doar un hash PBKDF2-SHA256 (310.000 iterații, salt aleator).
- După 3 parole greșite apare o pauză de 30s, care se dublează la fiecare greșeală (max. 15 min).
- Starea „deblocat” e ținută doar în memoria sesiunii, deci dispare la închiderea browserului.

**Limite (sincer):** o extensie nu poate fi la fel de sigură ca parola de Windows. Cineva care
știe ce face poate porni Chrome cu alt profil / ca Guest, sau poate porni Chrome cu extensiile
dezactivate din linia de comandă. Pentru acces ocazional (colegi, copii, familie) e foarte eficientă;
pentru date cu adevărat sensibile folosește și parola de Windows.

Dacă uiți parola: dezinstalează extensia și instaleaz-o din nou (se șterg și setările ei).

## Fișiere

| Fișier | Rol |
| --- | --- |
| `manifest.json` | configurarea extensiei (Manifest V3) |
| `background.js` | logica de blocare: reguli de redirecționare, scurtătură, idle, pornire |
| `lock.html/js` | ecranul de blocare |
| `newtab.html/js` | pagina de tab nou + setări |
| `common.js` | parolă (PBKDF2), setări, fundal |
| `styles.css` | stiluri comune |

Vremea vine de la Open-Meteo (gratuit, fără cont); fotografiile de fundal de la Lorem Picsum.
Poți folosi și o imagine proprie din Setări → Fundal → Imaginea mea.
