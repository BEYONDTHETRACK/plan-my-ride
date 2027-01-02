/* Sillage — pont natif (app iPhone / Android, Capacitor).
   Chargé seulement dans l'app, avant le script principal (inséré par scripts/build-www.mjs).
   index.html reste la même page que sur le web : ce fichier ne fait que combler ce que la WebView
   ne sait pas faire seule. */
(function () {
  var Cap = window.Capacitor;
  if (!Cap || !Cap.isNativePlatform || !Cap.isNativePlatform()) return;
  var P = Cap.Plugins || {};
  var platform = Cap.getPlatform();

  // Repères pour la page (CSS : html.native, html.native-ios, html.native-android)
  window.SILLAGE_NATIVE = platform;
  window.SILLAGE_WEB = 'https://app.sillage-ride.eu/index.html';
  document.documentElement.classList.add('native', 'native-' + platform);

  // ---- Encoche / îlot et barre d'état -----------------------------------------
  // Dans Safari, la barre d'adresse réserve le haut de l'écran ; dans l'app, la page commence
  // sous l'heure et l'îlot. On décale la page et on pose un bandeau de la couleur du fond
  // derrière la barre d'état, pour que rien ne défile dessous.
  var css = document.createElement('style');
  // Marges de l'écran (heure et îlot en haut, barre d'accueil en bas). build-www.mjs remplace tous les
  // env(safe-area-inset-top|bottom) de la page par ces deux variables.
  css.textContent =
    ':root{--sa-top:env(safe-area-inset-top,0px);--sa-bottom:env(safe-area-inset-bottom,0px)}' +
    // iPhone : iOS annonce parfois 0 pendant un moment ; on garde alors la dernière valeur connue (safeAreaKeep)
    'html.native-ios{--sa-top:max(env(safe-area-inset-top,0px),var(--sa-top-last,0px));--sa-bottom:max(env(safe-area-inset-bottom,0px),var(--sa-bottom-last,0px))}' +
    'html.native body{padding-top:var(--sa-top)}' +
    // pas de défilement de côté : la page et les panneaux ne bougent que de haut en bas
    'html.native,html.native body{overflow-x:hidden;overscroll-behavior-x:none}' +
    // pas d'effet élastique en haut et en bas : il faisait apparaître le fond sombre de l'app derrière la page
    'html.native{overscroll-behavior-y:none;background:var(--bg)}' +
    'html.native body::before{content:"";position:fixed;left:0;right:0;top:0;height:var(--sa-top);background:var(--bg);z-index:2147483000;pointer-events:none}' +
    // carte en plein écran : elle passe aussi sous l'heure et l'îlot
    'html.native body.fs-lock::before{display:none}' +
    // écran de connexion sur téléphone : le bandeau encre monte jusqu'en haut, derrière l'heure et l'îlot
    '@media (max-width:699.98px){html.native body.gated{padding-top:0}html.native body.gated::before{background:#0e1a24}}';
  document.head.appendChild(css);

  // iPhone (23/12/2026) : les deux marges tombaient à 0 par moments, la barre du bas se tassait et le titre passait
  // sous l'heure. Une sonde invisible a la hauteur de chaque marge ; on retient la dernière valeur non nulle, aussi
  // d'un lancement à l'autre. L'app iPhone reste en portrait : ces marges ne changent pas en cours de route.
  (function safeAreaKeep() {
    if (platform !== 'ios') return;
    var KEY = 'pmr-safe-area', id = screen.width + 'x' + screen.height, last = { id: id, top: 0, bottom: 0 };
    var root = document.documentElement;
    function put(side) { if (last[side] > 0) root.style.setProperty('--sa-' + side + '-last', last[side] + 'px'); }
    try { var old = JSON.parse(localStorage.getItem(KEY)); if (old && old.id === id) last = { id: id, top: +old.top || 0, bottom: +old.bottom || 0 }; } catch (e) {}
    put('top'); put('bottom');
    function start() {
      var probes = ['top', 'bottom'].map(function (side) {
        var el = document.createElement('div');
        el.setAttribute('aria-hidden', 'true');
        el.style.cssText = 'position:fixed;left:0;top:0;width:1px;visibility:hidden;pointer-events:none;height:env(safe-area-inset-' + side + ',0px)';
        root.appendChild(el);
        return { side: side, el: el };
      });
      function read() {
        var changed = false;
        probes.forEach(function (p) {
          var h = p.el.getBoundingClientRect().height;
          if (h > 0 && h !== last[p.side]) { last[p.side] = h; put(p.side); changed = true; }
        });
        if (changed) try { localStorage.setItem(KEY, JSON.stringify(last)); } catch (e) {}
      }
      read();
      if (window.ResizeObserver) { var ro = new ResizeObserver(read); probes.forEach(function (p) { ro.observe(p.el); }); }
      window.addEventListener('resize', read);
      document.addEventListener('visibilitychange', read);
    }
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  })();
  // et si quelque chose décale malgré tout la page de côté, on la remet en place
  window.addEventListener('scroll', function () { if (window.scrollX) window.scrollTo(0, window.scrollY); }, { passive: true });

  // ---- Écran de démarrage animé ----------------------------------------------
  // iOS impose un écran de lancement fixe (image) : on le prolonge par le même dessin, animé, posé
  // par-dessus la page, puis on retire l'écran natif sans fondu une fois notre écran affiché.
  // Même fond (#14201b), même logo à la même taille et au même endroit que assets/splash.png
  // (logo de 760 px centré à 1366, 1290 sur 2732 px, affiché en « aspect fill » : 1 px d'image = 100vmax / 2732).
  var SPLASH_MS = 3000, SPLASH_FADE = 300;
  var splashCss =
    '.app-splash{position:fixed;inset:0;z-index:2147483100;background:#14201b;transition:opacity .3s ease}' +
    '.app-splash.out{opacity:0;pointer-events:none}' +
    // l'écran de connexion masque tout le body sauf lui (body.gated > :not(.gate){display:none!important}) :
    // notre écran doit rester visible, connecté·e ou pas (spécificité plus forte que cette règle)
    'html.native body.gated>.app-splash,html.native body.public>.app-splash{display:block!important}' +
    '.app-splash-logo{position:absolute;left:50%;top:calc(50% - 2.8vmax);width:27.8vmax;height:25.3vmax;transform:translate(-50%,-50%)}' +
    '.app-splash-logo .ink{fill:#eef1ec}' +
    '.app-splash-logo .wheel{transform-origin:70px 48px;animation:app-wheel 2.4s linear infinite}' +
    '.app-splash-logo .ring{fill:none;stroke:#eef1ec;stroke-width:8}' +
    '.app-splash-logo .ray{fill:none;stroke:#e0a21b;stroke-width:3.5;stroke-linecap:round}' +
    '.app-splash-logo .sun{fill:#e0a21b}' +
    '.app-splash-logo .drop{fill:none;stroke:#5ba3da;stroke-width:5;stroke-linecap:round;animation:app-drop 1.6s cubic-bezier(.4,0,.8,.6) infinite}' +
    '.app-splash-logo .d2{animation-delay:.5s}.app-splash-logo .d3{animation-delay:1s}' +
    '@keyframes app-wheel{to{transform:rotate(360deg)}}' +
    '@keyframes app-drop{0%{transform:translateY(-4px);opacity:0}15%{opacity:1}75%{opacity:1}100%{transform:translateY(22px);opacity:0}}' +
    // le nom et le crédit apparaissent en fondu : l'écran natif ne montre que le logo
    '.app-splash-name{position:absolute;left:0;right:0;top:calc(50% + 10.9vmax);margin:0;text-align:center;font:800 4.6vmax/1 Archivo,system-ui,sans-serif;letter-spacing:-.03em;color:#eef1ec;animation:app-in .4s ease .15s both}' +
    '.app-splash-name b{font-weight:800;color:#e0a21b}' +
    '.app-splash-credit{position:absolute;left:0;right:0;bottom:calc(30px + var(--sa-bottom));display:flex;align-items:center;justify-content:center;gap:10px;animation:app-in .4s ease .15s both}' +
    '.app-splash-txt{font:700 13px/1 Archivo,system-ui,sans-serif;letter-spacing:.14em;color:#fff}' +
    '.app-splash-btt{height:30px;width:auto;display:block}' +
    '@keyframes app-in{from{opacity:0}to{opacity:1}}' +
    '@media (prefers-reduced-motion:reduce){.app-splash-logo .wheel,.app-splash-logo .drop{animation:none}}' +
    'html[data-motion="reduce"] .app-splash-logo .wheel,html[data-motion="reduce"] .app-splash-logo .drop{animation:none}';
  var splashHtml =
    '<svg class="app-splash-logo" viewBox="0 0 110 100" aria-hidden="true">' +
    '<defs><mask id="appSplashMask"><rect x="-10" y="-10" width="130" height="120" fill="#fff"/><circle cx="70" cy="48" r="31" fill="#000"/></mask></defs>' +
    '<g class="ink" mask="url(#appSplashMask)"><circle cx="44" cy="56" r="15"/><rect x="18" y="58" width="56" height="16" rx="8"/></g>' +
    '<g class="wheel"><circle class="ring" cx="70" cy="48" r="26"/><path class="ray" d="M82 48h5M78.5 56.5l3.5 3.5M70 60v5M61.5 56.5L58 60M58 48h-5M61.5 39.5L58 36M70 36v-5M78.5 39.5L82 36"/></g>' +
    '<circle class="sun" cx="70" cy="48" r="8"/>' +
    '<path class="drop d1" d="M28 82l-3 9"/><path class="drop d2" d="M41 82l-3 9"/><path class="drop d3" d="M54 82l-3 9"/></svg>' +
    '<p class="app-splash-name">Sillage<b>.cc</b></p>' +
    '<div class="app-splash-credit"><span class="app-splash-txt">POWERED BY</span><img class="app-splash-btt" src="btt-logo.png" alt="Beyond The Track"></div>';
  var splashStyle = document.createElement('style');
  splashStyle.textContent = splashCss;
  document.head.appendChild(splashStyle);
  var nativeHidden = false;
  function hideNative() {
    if (nativeHidden) return;
    nativeHidden = true;
    if (P.SplashScreen) P.SplashScreen.hide({ fadeOutDuration: 0 }).catch(function () {});
  }
  // filet de sécurité : l'écran natif part quoi qu'il arrive au bout de 1,5 s
  setTimeout(hideNative, 1500);
  function splashStart() {
    var el = document.createElement('div');
    el.className = 'app-splash';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = splashHtml;
    document.body.insertBefore(el, document.body.firstChild);
    var img = el.querySelector('img');
    var t0 = Date.now();
    function ready() {
      // deux images rendues avant de retirer l'écran natif, pour ne jamais montrer un fond vide
      requestAnimationFrame(function () { requestAnimationFrame(hideNative); });
    }
    if (img.complete) ready(); else { img.onload = ready; img.onerror = ready; }
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { el.remove(); }, SPLASH_FADE);
    }, Math.max(0, SPLASH_MS - (Date.now() - t0)));
  }
  if (document.body) splashStart(); else document.addEventListener('DOMContentLoaded', splashStart);

  // ---- Fichiers : export image, CSV, GPX -----------------------------------
  // La WebView ne sait ni télécharger (<a download>) ni partager des fichiers (navigator.share
  // absent sur Android) : on écrit le fichier dans le cache de l'app puis on ouvre la feuille
  // de partage du téléphone (Enregistrer dans Photos / Fichiers, WhatsApp, Strava…).
  function toB64(blob) {
    return new Promise(function (ok, ko) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { ko(r.error); };
      r.readAsDataURL(blob);
    });
  }
  function safeName(n) { return String(n || 'sillage').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120); }
  async function shareFiles(files, title) {
    if (!P.Filesystem || !P.Share) throw new Error('plugins absents');
    var uris = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var w = await P.Filesystem.writeFile({ path: safeName(f.name), data: await toB64(f), directory: 'CACHE' });
      uris.push(w.uri);
    }
    await P.Share.share({ title: title || 'Sillage', files: uris, dialogTitle: title || 'Sillage' });
  }

  // navigator.share({ files }) : utilisé par l'export image
  var webShare = navigator.share && navigator.share.bind(navigator);
  try {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: function () { return true; } });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async function (data) {
        data = data || {};
        if (data.files && data.files.length) {
          try { return await shareFiles(data.files, data.title); }
          catch (e) { if (/cancel/i.test(String(e && (e.message || e)))) { var a = new Error('AbortError'); a.name = 'AbortError'; throw a; } throw e; }
        }
        if (P.Share) return P.Share.share({ title: data.title, text: data.text, url: data.url });
        if (webShare) return webShare(data);
      }
    });
  } catch (e) {}

  // <a download href="blob:…">.click() : utilisé par le CSV, le GPX et l'export si le partage échoue
  var aClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    var a = this;
    if (a.hasAttribute('download') && /^(blob|data):/.test(a.href)) {
      fetch(a.href).then(function (r) { return r.blob(); })
        .then(function (b) { return shareFiles([new File([b], a.getAttribute('download') || 'sillage', { type: b.type })]); })
        .catch(function (e) { console.warn('Sillage: partage impossible', e); });
      return;
    }
    return aClick.call(a);
  };

  // ---- Position sur iPhone : module natif à la place de la géolocalisation de la page ----
  // 16/12/2026 (retour d'Antoine : après « Me localiser » et l'autorisation donnée, quitter la Carte ou l'app puis revenir
  // redemandait l'autorisation). Dans la WebView d'iOS, `navigator.geolocation` affiche sa propre question
  // (« app.sillage-ride.eu souhaite utiliser votre position ») que l'app ne peut ni retenir ni éviter : elle revient à chaque
  // nouvelle écoute. Le module Geolocation passe par l'autorisation du téléphone, demandée une seule fois par iOS puis retenue
  // (Réglages → Sillage → Position). On remplace donc ici les trois fonctions de `navigator.geolocation` et la question
  // `navigator.permissions.query({ name: 'geolocation' })` : la page (pmLocStart, pmLocResume…) ne change pas.
  // Android : rien à faire, Capacitor répond déjà à la WebView avec l'autorisation du téléphone.
  var G = P.Geolocation;
  if (platform === 'ios' && G && navigator.geolocation) (function () {
    var geo = navigator.geolocation, watches = {}, wn = 0;
    var granted = function (s) { return !!s && (s.location === 'granted' || s.coarseLocation === 'granted'); };
    var gErr = function (e) { // même forme que l'erreur du navigateur : 1 refusé, 2 position introuvable, 3 délai dépassé
      var m = String((e && (e.message || e.errorMessage)) || e || ''), c = String((e && e.code) || ''), t = m + ' ' + c;
      var code = e && e.code === 1 ? 1 : /GLOC-000[38]|denied|restricted|refus/i.test(t) ? 1 : /GLOC-0010|time ?out|in time/i.test(t) ? 3 : 2;
      return { code: code, message: m, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
    };
    var gOpt = function (o) { o = o || {}; return { enableHighAccuracy: !!o.enableHighAccuracy, timeout: o.timeout > 0 ? o.timeout : 20000, maximumAge: o.maximumAge > 0 ? o.maximumAge : 0 }; };
    var allowed = function () { // autorisation du téléphone : iOS ne pose la question que la première fois
      return G.checkPermissions().then(function (s) {
        if (granted(s)) return true;
        if (s && s.location === 'denied') return false;
        return G.requestPermissions().then(granted);
      });
    };
    var refused = function () { return { code: 1, message: 'permission denied' }; };
    var set = function (obj, name, fn) {
      var proto = Object.getPrototypeOf(obj);
      try { Object.defineProperty(proto && name in proto ? proto : obj, name, { value: fn, configurable: true, writable: true }); } catch (e) {}
      try { if (obj[name] !== fn) Object.defineProperty(obj, name, { value: fn, configurable: true, writable: true }); } catch (e) {}
      return obj[name] === fn;
    };
    var ok1 = set(geo, 'watchPosition', function (ok, ko, opt) {
      var id = ++wn, w = watches[id] = { off: false, cb: null };
      allowed().then(function (yes) {
        if (!yes) throw refused();
        return G.watchPosition(gOpt(opt), function (pos, err) {
          if (w.off) return;
          if (err || !pos) { if (typeof ko === 'function') ko(gErr(err)); return; }
          if (typeof ok === 'function') ok(pos);
        });
      }).then(function (cid) {
        if (w.off) { try { G.clearWatch({ id: cid }); } catch (e) {} delete watches[id]; } else w.cb = cid; // arrêtée avant d'avoir démarré
      }).catch(function (e) { if (!w.off && typeof ko === 'function') ko(gErr(e)); });
      return id;
    });
    var ok2 = set(geo, 'clearWatch', function (id) {
      var w = watches[id]; if (!w) return; w.off = true;
      if (w.cb != null) { try { G.clearWatch({ id: w.cb }); } catch (e) {} delete watches[id]; }
    });
    var ok3 = set(geo, 'getCurrentPosition', function (ok, ko, opt) {
      allowed().then(function (yes) { if (!yes) throw refused(); return G.getCurrentPosition(gOpt(opt)); })
        .then(function (pos) { if (typeof ok === 'function') ok(pos); })
        .catch(function (e) { if (typeof ko === 'function') ko(gErr(e)); });
    });
    if (!(ok1 && ok2 && ok3)) return; // la WebView garde ses fonctions : on ne touche pas non plus à la question des autorisations
    // « l'autorisation est-elle déjà donnée ? » : la page s'en sert pour remettre la position à la réouverture de la Carte
    var state = function () { return G.checkPermissions().then(function (s) { return { state: granted(s) ? 'granted' : s && s.location === 'denied' ? 'denied' : 'prompt', onchange: null }; }); };
    var perms = navigator.permissions, q0 = perms && typeof perms.query === 'function' ? perms.query.bind(perms) : null;
    var query = function (d) { if (d && d.name === 'geolocation') return state(); return q0 ? q0(d) : Promise.reject(new TypeError('permissions.query')); };
    if (perms) set(perms, 'query', query);
    else { try { Object.defineProperty(navigator, 'permissions', { value: { query: query }, configurable: true }); } catch (e) {} }
    window.SILLAGE_GEO = 'native';
  })();

  // ---- Bouton retour d'Android ---------------------------------------------
  // Même ordre que la touche Échap de la page : fenêtre, carte plein écran, panneau, page, puis l'app passe en arrière-plan.
  function esc() { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }
  if (P.App) P.App.addListener('backButton', function () {
    var dl = document.querySelectorAll('dialog[open]');
    if (dl.length) { dl[dl.length - 1].close(); return; }
    var b = document.body, fs = document.getElementById('mapCard');
    if ((fs && fs.classList.contains('map-fs')) || b.classList.contains('sheet-open') || b.classList.contains('lib-open')) { esc(); return; }
    P.App.minimizeApp();
  });

  // ---- Lien d'alerte ou lien testeur ouvert dans l'app -----------------------
  // https://…/index.html?route=…&date=…&time=… ou ?invite=CODE → même page, mêmes paramètres.
  // Fichier GPX ouvert avec Sillage depuis une autre appli (Partager → Sillage, « Ouvrir avec ») : lu puis passé à l'import.
  // 03/12/2026 (retour d'Antoine : sur iPhone rien ne s'importait, sans message) : chaque étape qui échoue s'affiche ; lecture par le
  // module Filesystem puis, à défaut, par la WebView ; (la vraie cause était dans la page : `window.handleFile` n'existait pas, voir test.html)
  // adresse de lancement relue au démarrage (getLaunchUrl) ; l'import attend que la
  // page ait rouvert son parcours de départ (window.SILLAGE_BOOTED), sinon celui-ci remplaçait la trace reçue.
  var TT = function (s, a) { try { return typeof window.sillageT === 'function' ? window.sillageT(s, a) : s.replace(/\{(\d+)\}/g, function (m, i) { return a[i]; }); } catch (e) { return s; } };
  function note(msg) { // message passager : celui de la page si elle est prête, sinon un bandeau en haut de l'écran
    try {
      if (typeof window.sillageToast === 'function' && !document.body.classList.contains('gated')) { window.sillageToast(msg, 9000); return; }
      var b = document.createElement('div'); b.setAttribute('role', 'status'); b.textContent = msg;
      b.style.cssText = 'position:fixed;left:12px;right:12px;top:calc(var(--sa-top) + 10px);z-index:99999;background:#14201b;color:#fff;border-radius:14px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,.35);font:15px/1.35 system-ui,sans-serif';
      document.body.appendChild(b); setTimeout(function () { if (b.parentNode) b.parentNode.removeChild(b); }, 9000);
    } catch (e) {}
  }
  function why(e) { return String((e && (e.message || e.errorMessage || e.code)) || e || '?').slice(0, 120); }
  function readGpx(url) {
    var fs = P.Filesystem ? P.Filesystem.readFile({ path: url, encoding: 'utf8' }).then(function (r) {
      if (!r || typeof r.data !== 'string' || !r.data) throw new Error('fichier vide'); return r.data;
    }) : Promise.reject(new Error('module Filesystem absent'));
    return fs.catch(function (e1) { // à défaut : la WebView lit le fichier par son adresse convertie (capacitor://…/_capacitor_file_/…)
      return fetch(Cap.convertFileSrc(url)).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
        .then(function (t) { if (!t) throw new Error('fichier vide'); return t; })
        .catch(function (e2) { throw new Error(why(e1) + ' ; ' + why(e2)); });
    });
  }
  var gpxLast = '', gpxAt = 0;
  function openGpx(url, launch) {
    var now = Date.now(); if (url === gpxLast && now - gpxAt < 5000) return; // même fichier annoncé deux fois (événement + adresse de lancement)
    // l'adresse de lancement reste la même tant que l'app tourne : on ne la reprend pas à chaque rechargement de la page
    try { if (launch && sessionStorage.getItem('sillage-gpx') === url) return; sessionStorage.setItem('sillage-gpx', url); } catch (e) {}
    gpxLast = url; gpxAt = now;
    var name = 'trace.gpx'; try { name = decodeURIComponent(url.split('?')[0].split('/').pop() || name); } catch (e) {}
    if (!/\.gpx$/i.test(name)) name += '.gpx';
    readGpx(url).then(function (txt) {
      var tries = 0, t = setInterval(function () {
        tries++;
        var ready = typeof window.handleFile === 'function' && !document.body.classList.contains('gated');
        // la page rouvre d'abord son parcours de départ ; sans ce repère au bout de 6 s (ancienne page), on importe quand même
        if (ready && (window.SILLAGE_BOOTED || tries > 24)) {
          clearInterval(t);
          try { window.handleFile(new File([txt], name, { type: 'application/gpx+xml' }), true); }
          catch (e) { note(TT("« {0} » n'a pas pu être importé : {1}", [name, why(e)])); }
        } else if (tries > 120) { clearInterval(t); note(TT("Connecte-toi à Sillage, puis rouvre « {0} » avec Sillage.", [name])); }
      }, 250);
    }).catch(function (e) { note(TT("« {0} » n'a pas pu être lu : {1}", [name, why(e)])); });
  }
  // Retour de garmin-callback.html (23/12/2026) : cc.sillage.app://garmin?garmin=ok|error|cancel → la page relit l'état de la liaison
  var gmAt = 0;
  function garminBack(url, launch) {
    if (Date.now() - gmAt < 5000) return; // même retour annoncé deux fois
    try { if (launch && sessionStorage.getItem('sillage-garmin')) return; sessionStorage.setItem('sillage-garmin', '1'); } catch (e) {}
    gmAt = Date.now();
    var res = (/[?&]garmin=(ok|error|cancel)\b/.exec(url) || [])[1] || '', tries = 0, t = setInterval(function () {
      if (typeof window.sillageGarmin === 'function' && !document.body.classList.contains('gated')) { clearInterval(t); window.sillageGarmin(res); }
      else if (++tries > 120) clearInterval(t);
    }, 250);
  }
  // Widget iPhone « Ajouter un point ici » (23/12/2026) : cc.sillage.app://poi → window.sillagePoi (Carte à la position, ajout ouvert).
  // La demande est gardée une minute : au retour après 1 h, la page se recharge et la perdrait sinon.
  var poiAt = 0;
  function openPoi(launch) {
    if (Date.now() - poiAt < 3000) return; // même toucher annoncé deux fois (événement + adresse de lancement)
    try { if (launch && sessionStorage.getItem('sillage-poi')) return; sessionStorage.setItem('sillage-poi', '1'); sessionStorage.setItem('sillage-poi-todo', String(Date.now())); } catch (e) {}
    poiAt = Date.now(); runPoi();
  }
  function runPoi() {
    var tries = 0, t = setInterval(function () {
      tries++;
      if (typeof window.sillagePoi === 'function' && !document.body.classList.contains('gated') && (window.SILLAGE_BOOTED || tries > 24)) {
        clearInterval(t); try { sessionStorage.removeItem('sillage-poi-todo'); } catch (e) {}
        window.sillagePoi();
      } else if (tries > 240) clearInterval(t);
    }, 250);
  }
  try { if (Date.now() - Number(sessionStorage.getItem('sillage-poi-todo') || 0) < 60000) { poiAt = Date.now(); runPoi(); } } catch (e) {}
  // Widgets « Prochaine sortie » et « Commute » : cc.sillage.app://ride?route=…&date=…&time=… et cc.sillage.app://commute?open=taf
  // → la page avec ces paramètres, comme un lien de notification. Sans paramètre : l'app s'ouvre, rien de plus.
  var wlAt = 0;
  function widgetLink(url, launch) {
    if (Date.now() - wlAt < 3000) return;
    try { if (launch && sessionStorage.getItem('sillage-wlink') === url) return; sessionStorage.setItem('sillage-wlink', url); } catch (e) {}
    wlAt = Date.now();
    var i = url.indexOf('?'); if (i > 0) location.replace(location.pathname + url.slice(i));
  }
  function onUrl(url, launch) {
    if (/^cc\.sillage\.app:\/\/(ride|commute)\b/i.test(url || '')) { widgetLink(url, launch); return true; }
    if (/^cc\.sillage\.app:\/\/poi\b/i.test(url || '')) { openPoi(launch); return true; }
    if (/^(file|content):/i.test(url || '')) { openGpx(url, launch); return true; }
    if (/^cc\.sillage\.app:\/\/garmin\b/i.test(url || '')) { garminBack(url, launch); return true; }
    return false;
  }
  // Widgets iPhone (plugin SillageWidget, SceneDelegate.swift) : la page y range la clé des widgets et les fait rafraîchir.
  if (platform === 'ios' && Cap.isPluginAvailable && Cap.isPluginAvailable('SillageWidget')) {
    window.sillageWidget = {
      save: function (token) { return Cap.nativePromise('SillageWidget', 'save', { token: token }); },
      clear: function () { return Cap.nativePromise('SillageWidget', 'clear', {}); },
      reload: function () { return Cap.nativePromise('SillageWidget', 'reload', {}); }
    };
  }
  // iPhone : connexion Garmin dans la fenêtre du système (plugin SillageAuth, SceneDelegate.swift). iOS la referme dès que
  // garmin-callback.html renvoie vers cc.sillage.app:// : ni Safari, ni question « Ouvrir dans Sillage ? » au retour.
  // Android garde le navigateur et l'adresse cc.sillage.app://garmin.
  if (platform === 'ios' && Cap.isPluginAvailable && Cap.isPluginAvailable('SillageAuth')) {
    window.sillageAuth = function (url) {
      return Cap.nativePromise('SillageAuth', 'start', { url: url, scheme: 'cc.sillage.app' }).then(function (r) {
        return (/[?&]garmin=(ok|error|cancel)\b/.exec((r && r.url) || '') || [])[1] || 'error';
      }, function (e) { return e && e.code === 'CANCELED' ? 'cancel' : 'error'; });
    };
  }
  if (P.App) P.App.addListener('appUrlOpen', function (ev) {
    if (onUrl(ev && ev.url)) return;
    try {
      var u = new URL(ev.url), q = u.search;
      if (q && q !== location.search) location.replace(location.pathname + q + (u.hash || ''));
    } catch (e) {}
  });
  // démarrage par un fichier : si l'événement ne nous est pas parvenu, l'adresse de lancement le donne aussi (fichiers seulement)
  if (P.App && P.App.getLaunchUrl) P.App.getLaunchUrl().then(function (r) { if (r && r.url) onUrl(r.url, true); }).catch(function () {});

  // Toucher une notification (Firebase) : ouvre le lien de l'alerte comme un lien profond.
  // Notification reçue app ouverte (Android ne l'affiche pas dans ce cas) : bandeau en haut de l'écran, 6 s ; le toucher suit le lien.
  if (P.FirebaseMessaging) P.FirebaseMessaging.addListener('notificationReceived', function (ev) {
    try {
      var n = (ev && ev.notification) || {}, d = n.data || {};
      if (window.SILLAGE_NATIVE !== 'android' || (!n.title && !n.body)) return; // iPhone : bannière native (presentationOptions)
      var b = document.createElement('div');
      b.setAttribute('role', 'status');
      b.style.cssText = 'position:fixed;left:12px;right:12px;top:calc(var(--sa-top) + 10px);z-index:99999;background:#14201b;color:#fff;border-radius:14px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,.35);font:15px/1.35 system-ui,sans-serif;cursor:pointer';
      var t = document.createElement('b'); t.textContent = n.title || 'Sillage'; t.style.display = 'block';
      var m = document.createElement('span'); m.textContent = n.body || '';
      b.appendChild(t); b.appendChild(m); document.body.appendChild(b);
      var gone = function () { if (b.parentNode) b.parentNode.removeChild(b); };
      b.addEventListener('click', function () { gone(); try { var u = new URL(d.url || '/', location.href); if (u.search && u.search !== location.search) location.replace(location.pathname + u.search + (u.hash || '')); } catch (e) {} });
      setTimeout(gone, 6000);
    } catch (e) {}
  });
  if (P.FirebaseMessaging) P.FirebaseMessaging.addListener('notificationActionPerformed', function (ev) {
    try {
      var d = (ev && ev.notification && ev.notification.data) || {}, u = new URL(d.url || '/', location.href), q = u.search;
      if (q && q !== location.search) location.replace(location.pathname + q + (u.hash || ''));
    } catch (e) {}
  });

  // ---- Barre d'état : texte clair sur fond sombre, et l'inverse ---------------
  function isDark() {
    var t = document.documentElement.getAttribute('data-theme');
    return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  }
  // écran de connexion sur téléphone : bandeau encre derrière l'heure, quel que soit le thème (sauf si l'onboarding le recouvre)
  var narrow = matchMedia('(max-width:699.98px)');
  function gateBar() {
    var b = document.body, onb = document.getElementById('onb');
    return !!b && narrow.matches && b.classList.contains('gated') && !(onb && onb.open);
  }
  var barLast = '';
  function bar() {
    if (!P.StatusBar) return;
    var gate = gateBar(), dark = gate || isDark(), key = gate + '|' + dark;
    if (key === barLast) return;
    barLast = key;
    P.StatusBar.setStyle({ style: dark ? 'DARK' : 'LIGHT' }).catch(function () {});
    if (platform === 'android') P.StatusBar.setBackgroundColor({ color: gate ? '#0e1a24' : dark ? '#121b17' : '#f1f3f0' }).catch(function () {});
  }
  new MutationObserver(bar).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', bar);
  narrow.addEventListener('change', bar);
  document.addEventListener('DOMContentLoaded', function () {
    bar();
    var mo = new MutationObserver(bar), onb = document.getElementById('onb');
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    if (onb) mo.observe(onb, { attributes: true, attributeFilter: ['open'] });
  });
})();
