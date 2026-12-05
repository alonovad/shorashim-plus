var CACHE_NAME = 'shorashim-v259';
// CDN libs — these never change, safe to cache-first
var CDN_URLS = [
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-functions-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-storage-compat.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.2/html2pdf.bundle.min.js'
];
// App files — these change on deploy, need network-first
var APP_URLS = [
  '/',
  '/index.html',
  '/css/style.css',
  '/css/theme-neon.css',
  '/css/theme-soft.css',
  '/css/soft-ui.css',
  '/js/app.js',
  '/js/db.js',
  '/js/ownership.js',
  '/js/comments.js',
  '/js/audit.js',
  '/js/sites.js',
  '/js/schedule.js',
  '/js/leave.js',
  '/js/timeclock.js',
  '/js/team.js',
  '/js/payroll.js',
  '/js/monthly-report.js',
  '/js/hours-report.js',
  '/js/payslip-form.js',
  '/js/taskboard.js',
  '/js/fieldreport.js',
  '/js/pestmonitor.js',
  '/js/orders.js',
  '/js/agriplan.js',
  '/js/harvest.js',
  '/js/prices.js',
  '/js/farm-intake.js',
  '/js/fleet.js',
  '/js/irrigation-sys.js',
  '/js/cropprog.js',
  '/js/opcost.js',
  '/js/scoutplan.js',
  '/js/weather.js',
  '/js/home.js',
  '/js/knowledge-guides.js',
  '/js/knowledge.js',
  '/js/traps.js',
  '/js/satellite.js',
  '/js/plotrec.js',
  '/js/shipments.js',
  '/js/cashflow.js',
  '/js/plotedit.js',
  '/js/geoedit.js',
  '/js/plotimport.js',
  '/js/treemap.js',
  '/js/plotregister.js',
  '/js/worklogedit.js',
  '/js/rebar.js',
  '/js/shed3d.js',
  '/js/gates.js',
  '/js/livingunit.js',
  '/js/livingview3d.js',
  '/js/livingedit.js',
  '/js/buildplan-core.js',
  '/js/buildplan-geom.js',
  '/js/buildplan-draw.js',
  '/js/buildplan-map.js',
  '/js/buildplan-ui.js',
  '/js/buildplan-link.js',
  '/js/buildplan-ledger.js',
  '/js/buildplan-plan.js',
  '/js/frame.js',
  '/js/display-settings.js',
  '/js/stickyactions.js',
  '/js/exitguard.js',
  '/js/maintenance.js',
  '/js/maintjournal.js',
  '/js/mattrack.js',
  '/js/maintenance-schedule.js',
  '/js/spray-pest-link.js',
  '/js/spray-reconstruct.js',
  '/js/spray-edit.js',
  '/js/spray-bulk.js',
  '/js/map-filter.js',
  '/js/map-region.js',
  '/js/report-map.js',
  '/js/plotmap.js',
  '/js/wxhist.js',
  '/js/changelog.js',
  '/js/radar.js',
  '/js/report-theme.js',
  '/js/effects.js',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png'
];
// Install — precache CDN libs + app files.
//
// App files are fetched with cache:'reload', straight from the server. A
// plain cache.addAll() is answered by the browser's HTTP cache, and Firebase
// Hosting served JS with a max-age of about an hour — so for an hour after
// every deploy a NEW service worker filled its NEW cache with the OLD files
// from disk, and bumping CACHE_NAME changed the label without changing the
// contents. That is how a browser ended up running a buildplan-ui.js older
// than the repo and an index.html from before frame.js existed.
// CDN URLs are versioned and immutable, so the disk copy of those is fine.
self.addEventListener('install', function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      var fresh = APP_URLS.map(function(u) { return new Request(u, { cache: 'reload' }); });
      return cache.addAll(CDN_URLS.concat(fresh));
    })
  );
  self.skipWaiting();
});
// Activate — purge ALL old caches
self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys().then(function(names) {
      return Promise.all(
        names.filter(function(name) { return name !== CACHE_NAME; })
          .map(function(name) { return caches.delete(name); })
      );
    })
  );
  self.clients.claim();
});
// Fetch strategy:
//   CDN libs → cache-first (immutable, versioned URLs)
//   App files (same origin) → this version's cache (one whole version per page)
//   Firebase/API → passthrough (no caching)
self.addEventListener('fetch', function(event) {
  if (event.request.method !== 'GET') return;
  var url = event.request.url;
  // Skip browser-extension requests (Cache API rejects non-http schemes)
  if (url.indexOf('chrome-extension://') === 0) return;
  if (url.indexOf('moz-extension://')    === 0) return;
  if (url.indexOf('safari-extension://') === 0) return;
  // Skip Firebase/API — let them pass through
  if (url.indexOf('firestore.googleapis.com') !== -1) return;
  if (url.indexOf('identitytoolkit.googleapis.com') !== -1) return;
  if (url.indexOf('securetoken.googleapis.com') !== -1) return;
  if (url.indexOf('securetoken.google.com') !== -1) return;
  if (url.indexOf('corsproxy.io') !== -1) return;
  if (url.indexOf('data.gov.il') !== -1) return;
  if (url.indexOf('rainviewer.com') !== -1) return;   // radar frames change every 10 min - never cache
  // CDN libs → cache-first (they never change)
  var isCDN = url.indexOf('cdnjs.cloudflare.com') !== -1 ||
              url.indexOf('gstatic.com/firebasejs') !== -1;
  if (isCDN) {
    event.respondWith(
      caches.match(event.request).then(function(cached) {
        return cached || fetch(event.request).then(function(response) {
          if (response && response.status === 200) {
            var clone = response.clone();
            caches.open(CACHE_NAME).then(function(cache) {
              cache.put(event.request, clone);
            });
          }
          return response;
        });
      })
    );
    return;
  }
  // ── App files: one version at a time ──
  // Same-origin files come from THIS worker's cache, which install() filled
  // in one go, straight from the server. So a page is always one whole
  // version: never new app.js with an old agriplan.js. A deploy changes
  // sw.js (CACHE_NAME), the browser installs the new worker in the
  // background, and the page (index.html) reloads as soon as no window is
  // open, or asks the user to finish and reload. No time race, no mixing.
  var u;
  try { u = new URL(url); } catch (e) { return; }
  if (u.origin === self.location.origin) {
    if (u.pathname.indexOf('/__/') === 0) return;           // Firebase reserved
    var isNav = event.request.mode === 'navigate';
    event.respondWith(
      caches.open(CACHE_NAME).then(function(cache) {
        return cache.match(isNav ? '/index.html' : event.request, { ignoreSearch: isNav }).then(function(hit) {
          if (hit) return hit;
          // Not precached (a file loaded on demand): fetch fresh, keep it
          // for this version only (the next version purges the cache).
          var req = isNav ? new Request(url, { cache: 'no-cache', credentials: 'same-origin' })
                          : new Request(event.request, { cache: 'no-cache' });
          return fetch(req).then(function(r) {
            if (r && r.status === 200 && !isNav) cache.put(event.request, r.clone());
            return r;
          });
        });
      })
    );
    return;
  }
  // Other sites (map tiles, images, on-demand libraries): network first,
  // cached copy only when offline.
  event.respondWith(
    fetch(event.request).then(function(r) {
      if (r && r.status === 200 && r.type !== 'opaque') {
        var clone = r.clone();
        caches.open(CACHE_NAME).then(function(cache) { cache.put(event.request, clone); });
      }
      return r;
    }, function() {
      return caches.match(event.request).then(function(c) { return c || Response.error(); });
    })
  );
});
