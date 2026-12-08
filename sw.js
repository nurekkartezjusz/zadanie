// =========================================================
//  ▼▼▼ NIE USUWAJ – symulacja sieci dla panelu testów ▼▼▼
//  Panel może „wyłączyć sieć” albo ją spowolnić. Działa to na
//  każde wywołanie fetch() w tym pliku, więc testuje TWOJE strategie.
// =========================================================
let symulacja = { offline: false, opoznienieMs: 0 };
const prawdziwyFetch = self.fetch.bind(self);
self.fetch = async (...argumenty) => {
  if (symulacja.offline) throw new TypeError('Symulowany brak sieci (panel testów)');
  if (symulacja.opoznienieMs) await new Promise((r) => setTimeout(r, symulacja.opoznienieMs));
  return prawdziwyFetch(...argumenty);
};
const prawdziweRespondWith = FetchEvent.prototype.respondWith;
FetchEvent.prototype.respondWith = function (odpowiedz) {
  this.__obsluzone = true;
  return prawdziweRespondWith.call(this, odpowiedz);
};
self.addEventListener('message', (event) => {
  if (event.data?.typ === 'symulacja') {
    symulacja = { offline: Boolean(event.data.offline), opoznienieMs: Number(event.data.opoznienieMs) || 0 };
    event.ports[0]?.postMessage('ok');
  }
});
// ▲▲▲ koniec bloku NIE USUWAJ ▲▲▲

// =========================================================
//  sw.js – Ptasi Dziennik – TWOJE ZADANIE
//
//  Na razie ten Service Worker przepuszcza wszystko do sieci,
//  więc bez internetu aplikacja nie działa. Zrób z niej offline-first.
//  Pracuj po kolei według poziomów z panelu testów (TODO 1–6).
// =========================================================

importScripts('./js/db.js');

// TODO 1 (poziom 1–2): stałe
//   - WERSJA, np. 'v1'
//   - osobne nazwy cache Z WERSJĄ na końcu, np. `ptasi-statyczny-${WERSJA}`,
//     `ptasi-dane-${WERSJA}`, `ptasi-obrazy-${WERSJA}` (słowo „obrazy” jest ważne dla panelu)
//   - APP_SHELL: lista plików potrzebnych do startu bez sieci
//     (strona, offline.html, CSS, wszystkie pliki JS, data/gatunki.json, img/zastepczy.svg…)
const WERSJA = 'v1';
const WERSJA_STATYCZNA = 'v5';

const CACHE_STATIC = `ptasi-statyczny-${WERSJA_STATYCZNA}`;
const CACHE_DANE = `ptasi-dane-${WERSJA}`;
const CACHE_OBRAZY = `ptasi-obrazy-${WERSJA}`;

const APP_SHELL = [
  './',
  './index.html',
  './offline.html',
  './css/style.css',
  './js/app.js',
  './js/db.js',
  './js/panel-testow.js',
  './data/gatunki.json',
  './img/zastepczy.svg'
];

// TODO 2 (poziom 1): install – zapisz APP_SHELL w cache (event.waitUntil + cache.addAll)
self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(CACHE_STATIC).then(cache => cache.addAll(APP_SHELL)),
      caches.open(CACHE_OBRAZY)
    ])
  );
});

// TODO 3 (poziom 2): activate – usuń wszystkie cache, których nazwy nie są aktualne
//   (caches.keys() + caches.delete()). Panel sprawdzi, czy zniknął „ptasi-statyczny-v0”.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async (names) => {
      await Promise.all(
        names.map((name) => {
          if (
            name !== CACHE_STATIC &&
            name !== CACHE_DANE &&
            name !== CACHE_OBRAZY
          ) {
            return caches.delete(name);
          }
        })
      );

      await self.clients.claim();
    })
  );
});

// TODO 4: fetch – router. Każdy rodzaj zasobu potrzebuje innej strategii:
//   - url.pathname zaczyna się od '/api/'   → dane: network first z limitem czasu 3 s (TODO 6)
//   - request.destination === 'image'       → obrazki: cache first + limit 10 wpisów
//                                              + img/zastepczy.svg, gdy brak sieci (TODO 5)
//   - request.mode === 'navigate'           → strony: app shell z cache ({ ignoreSearch: true }),
//                                              potem sieć, na końcu offline.html
//   - pozostałe (CSS, JS, JSON)             → cache first
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin
  ) {
    return;
  }

  // API -> network first
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirstZLimitem(request));
    return;
  }

  // obrazki -> cache first
  if (request.destination === 'image') {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;

        return fetch(request)
          .then(async (response) => {
            const copy = response.clone();

            const cache = await caches.open(CACHE_OBRAZY);
            await cache.put(request, copy);
            await przytnijCache(CACHE_OBRAZY, 10);

            return response;
          })
          .catch(() => caches.match("./img/zastepczy.svg"));
      })
    );
    return;
  }

  // strony -> app shell
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.match(request, { ignoreSearch: true })
        .then((cached) => {
          if (cached) return cached;

          return fetch(request)
            .catch(() => caches.match('./offline.html'));
        })
    );
    return;
  }

  // CSS/JS/JSON -> cache first
  event.respondWith(
    caches.match(request)
      .then((cached) => cached || fetch(request))
  );
});
// TODO 5 (poziom 2): funkcja przytnijCache(nazwa, max) – usuń najstarsze wpisy,
//   gdy w cache jest ich więcej niż max (cache.keys() zwraca je w kolejności dodania)

async function przytnijCache(nazwa, max) {
  const cache = await caches.open(nazwa);
  const klucze = await cache.keys();

  while (klucze.length > max) {
    await cache.delete(klucze[0]);
    klucze.shift();
  }
}

// TODO 6 (poziom 3): funkcja networkFirstZLimitem(request)
//   - wyślij żądanie do sieci; udaną odpowiedź zapisz w cache (pamiętaj o res.clone())
//   - jeśli sieć nie odpowie w 3 s (Promise.race) albo zgłosi błąd – oddaj kopię z cache
//   - brak kopii i brak sieci → new Response('[]', { headers: { 'Content-Type': 'application/json' } })
//   - wskazówka: dopisz do odpowiedzi z cache nagłówek 'X-Z-Cache', a app.js pokaże
//     „Brak połączenia – pokazuję ostatnio zapisane dane”

async function networkFirstZLimitem(request) {
  const cache = await caches.open(CACHE_DANE);

  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), 3000)
      )
    ]);

    await cache.put(request, response.clone());
    return response;

  } catch (err) {
    const cached = await cache.match(request);

    if (cached) {
      const copy = new Response(await cached.clone().blob(), cached);
      copy.headers.set('X-Z-Cache', 'true');
      return copy;
    }

    return new Response('[]', {
      headers: {
        'Content-Type': 'application/json'
      }
    });
  }
}

self.addEventListener('sync', (event) => {
  if (event.tag !== 'wyslij-kolejke') return;

  event.waitUntil((async () => {
    const kolejka = await kolejkaDB.wszystkie();
    for (const obserwacja of kolejka) {
      const response = await fetch('/api/obserwacje', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(obserwacja),
      });
      if (!response.ok) throw new Error(`Błąd wysyłania obserwacji: ${response.status}`);
      await kolejkaDB.usun(obserwacja.id);
      const klienci = await self.clients.matchAll({ type: 'window' });
      for (const klient of klienci) {
        klient.postMessage({ typ: 'kolejka-zmieniona' });
      }
    }
  })());
});

// =========================================================
//  ▼▼▼ NIE USUWAJ – musi zostać NA KOŃCU pliku ▼▼▼
//  Żądania, których nie obsłużył Twój kod, w trybie symulacji
//  offline kończą się błędem sieci – tak jak naprawdę bez internetu.
// =========================================================
self.addEventListener('fetch', (event) => {
  if (symulacja.offline && !event.__obsluzone && new URL(event.request.url).origin === self.location.origin) {
    event.respondWith(Response.error());
  }
});
// ▲▲▲ koniec bloku NIE USUWAJ ▲▲▲
