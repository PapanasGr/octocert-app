/* OctoCert · online loader (Φάση 1)
   - σύνδεση μέσω Supabase Auth
   - οι καταχωρίσεις της πλατφόρμας (octo_registry) φυλάγονται στον πίνακα kv, με ζωντανή ενημέρωση
   - τα δεδομένα των καρτελών κατεβαίνουν κρυπτογραφημένα και ανοίγουν με κλειδί που δίνει η βάση μόνο σε ενεργούς χρήστες
   - τα στίγματα χώρων φυλάγονται στον πίνακα pins */
(function () {
  'use strict';
  var CFG = window.OCTO_CFG || {}, BOARD = document.currentScript.getAttribute('data-board');
  var LS = window.localStorage, setI = Storage.prototype.setItem, getI = Storage.prototype.getItem;
  var LOCAL = { me: 1, loggedOut: 1, idleOut: 1 };            // ανά χρήστη/συσκευή: δεν μοιράζονται
  var wait = function (t) { var w = document.getElementById('octo-wait'); if (!w) return; var x = w.querySelector('.ow-txt'); if (x) x.textContent = t; else w.textContent = t; if (/απέτυχε|ρυθμιστεί/.test(t)) { var r = w.querySelector('.ow-ring'); if (r) r.style.animation = 'none'; } };
  var reveal = function () {   // το εικονίδιο φόρτωσης φεύγει μόλις η καρτέλα έχει σχεδιαστεί
    var t0 = Date.now(), done = false, hide = function () { if (done) return; done = true; var w = document.getElementById('octo-wait'); if (!w) return; w.classList.add('out'); setTimeout(function () { w.remove(); }, 260); };
    var ok = function () { var r = document.getElementById('dc-root'); if (!r) return false; var m = r.querySelector('main') || r; return (m.innerText || '').replace(/\s+/g, '').length > 40 && !/\{\{/.test((m.innerText || '').slice(0, 400)); };
    var tick = function () { if (done) return; if (ok() || Date.now() - t0 > 20000) { requestAnimationFrame(function () { requestAnimationFrame(hide); }); return; } setTimeout(tick, 80); };
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(function () { setTimeout(tick, 60); });
  };
  var toLogin = function (why) { location.replace('index.html?next=' + encodeURIComponent(BOARD) + (why ? '&why=' + why : '')); };
  if (!window.supabase || !CFG.url) { wait('Η πλατφόρμα δεν έχει ρυθμιστεί.'); return; }
  var sb = window.supabase.createClient(CFG.url, CFG.anon, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'octo_auth' } });
  window.__octoSB = sb;
  var b64d = function (s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  var txt = function (ab) { return new TextDecoder('utf-8').decode(ab); };
  var SES = null, ME = null, KEY = null, PAGE = null;   // PAGE: η πηγή της καρτέλας, για το runtime που ξαναδιαβάζει τη σελίδα

  // ---------- κρυπτογραφημένα αρχεία (e/<όνομα>) με μνήμη ανά έκδοση
  var CACHE = 'octo-e';
  try { if (window.caches) caches.open(CACHE).then(function (C) { C.keys().then(function (ks) { ks.forEach(function (rq) { if (rq.url.indexOf('/e/' + CFG.ver + '/') === -1) C.delete(rq); }); }); }); } catch (e) {}
  var getEnc = function (name) {
    var url = 'e/' + CFG.ver + '/' + name;
    var fromNet = function () { return fetch(url).then(function (r) { if (!r.ok) throw new Error('missing ' + name); var c = r.clone(); try { caches.open(CACHE).then(function (C) { C.put(url, c); }); } catch (e) {} return r.arrayBuffer(); }); };
    var p = window.caches ? caches.open(CACHE).then(function (C) { return C.match(url); }).then(function (m) { return m ? m.arrayBuffer() : fromNet(); }, fromNet) : fromNet();
    return p.then(function (buf) { var u = new Uint8Array(buf); return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, KEY, u.slice(12)); });
  };

  // ---------- καταχωρίσεις (kv)
  var SNAP = {}, G = {}, pend = {}, tmr = null, lastAt = '';
  var X = {}, SNAPX = {}, isX = function (k) { return k.slice(0, 2) === '__'; };   // __ls:… και __idb:… : αποθήκες εκτός registry
  var rows2g = function (rows) { rows.forEach(function (r) { if (LOCAL[r.key]) return; if (isX(r.key)) { if (r.value === null) delete X[r.key]; else X[r.key] = r.value; SNAPX[r.key] = JSON.stringify(r.value); if (r.updated_at > lastAt) lastAt = r.updated_at; return; } if (r.value === null) delete G[r.key]; else G[r.key] = r.value; SNAP[r.key] = JSON.stringify(r.value); if (r.updated_at > lastAt) lastAt = r.updated_at; }); };
  var writeLocal = function () { try { setI.call(LS, 'octo_registry', JSON.stringify(G)); } catch (e) {} try { window.__octoRegistry = G; if (window.top !== window) window.top.__octoRegistry = G; } catch (e) {} };
  var loadKV = function () {
    var cache = null; try { cache = JSON.parse(getI.call(LS, 'octo_kv_cache') || 'null'); } catch (e) {}
    var q = sb.from('kv').select('key,value,updated_at');
    if (cache && cache.uid === SES.user.id && cache.at) { G = cache.g || {}; X = cache.x || {}; lastAt = cache.at; Object.keys(G).forEach(function (k) { SNAP[k] = JSON.stringify(G[k]); }); Object.keys(X).forEach(function (k) { SNAPX[k] = JSON.stringify(X[k]); }); q = q.gt('updated_at', cache.at); }
    return q.then(function (r) { if (r.error) throw r.error; rows2g(r.data || []); });
  };
  var saveCache = function () { try { setI.call(LS, 'octo_kv_cache', JSON.stringify({ uid: SES.user.id, at: lastAt, g: G, x: X })); } catch (e) {} };
  var push = function (keepalive) {
    if (tmr) { clearTimeout(tmr); tmr = null; }
    var ks = Object.keys(pend); if (!ks.length) return; var rows = ks.map(function (k) { return { key: k, value: pend[k] === undefined ? null : pend[k] }; }); pend = {};
    var tok = SES && SES.access_token;
    try { fetch(CFG.url + '/rest/v1/kv?on_conflict=key', { method: 'POST', keepalive: !!keepalive, headers: { apikey: CFG.anon, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) })
      .then(function (r) { if (!r.ok) throw new Error('kv ' + r.status); saveCache(); }).catch(function (e) { console.error(e); rows.forEach(function (x) { if (!(x.key in pend)) pend[x.key] = x.value === null ? undefined : x.value; }); try { window.__octoToast && window.__octoToast('Η αποθήκευση απέτυχε. Έλεγξε τη σύνδεση στο διαδίκτυο.'); } catch (x) {} tmr = setTimeout(function () { push(); }, 5000); }); } catch (e) { console.error(e); }
  };
  var onRegWrite = function (v) {
    var g; try { g = JSON.parse(v) || {}; } catch (e) { return; }
    if ((g.loggedOut && !G.loggedOut) || (g.idleOut && !G.idleOut)) { var why = g.idleOut ? 'idle' : 'out'; G.loggedOut = g.loggedOut; G.idleOut = g.idleOut; flushNow(); sb.auth.signOut().then(function () { toLogin(why); }, function () { toLogin(why); }); return; }
    Object.keys(g).forEach(function (k) { if (LOCAL[k]) return; var s = JSON.stringify(g[k]); if (SNAP[k] !== s) { SNAP[k] = s; pend[k] = g[k]; } });
    Object.keys(SNAP).forEach(function (k) { if (!(k in g) && SNAP[k] !== 'null') { SNAP[k] = 'null'; pend[k] = undefined; } });
    G = g; if (Object.keys(pend).length && !tmr) tmr = setTimeout(function () { push(); }, 400);
  };
  var flushNow = function () { if (Object.keys(pend).length) push(true); };
  var setX = function (k, v) { var s = JSON.stringify(v === undefined ? null : v); if (SNAPX[k] === s) return; SNAPX[k] = s; if (v === undefined) delete X[k]; else X[k] = v; pend[k] = v; if (!tmr) tmr = setTimeout(function () { push(); }, 400); };
  var LSYNC = { octo_edu_idx: 1, octo_edu_seen: 1 };   // κοινά για όλους, όχι μόνο στον browser
  Storage.prototype.setItem = function (k, v) { setI.call(this, k, v); if (this === LS && SES) { if (k === 'octo_registry') onRegWrite(v); else if (LSYNC[k]) setX('__ls:' + k, String(v)); } };
  window.addEventListener('pagehide', flushNow); document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushNow(); });
  var live = function () {
    sb.channel('octo-kv').on('postgres_changes', { event: '*', schema: 'public', table: 'kv' }, function (pl) {
      var r = pl.new; if (!r || !r.key || LOCAL[r.key]) return; var s = JSON.stringify(r.value);
      if (r.updated_at > lastAt) lastAt = r.updated_at;
      if (isX(r.key)) { if (SNAPX[r.key] === s || r.key in pend) return; SNAPX[r.key] = s; if (r.value === null) delete X[r.key]; else X[r.key] = r.value;
        if (r.key.indexOf('__ls:') === 0 && r.value !== null) { try { setI.call(LS, r.key.slice(5), r.value); } catch (e) {} }
        saveCache(); try { window.dispatchEvent(new Event('octo-edu-chg')); } catch (e) {} return; }
      if (SNAP[r.key] === s || r.key in pend) return;
      G = JSON.parse(getI.call(LS, 'octo_registry') || '{}') || {}; if (r.value === null) delete G[r.key]; else G[r.key] = r.value; SNAP[r.key] = s;
      writeLocal(); saveCache(); try { window.dispatchEvent(new CustomEvent('octo-registry')); } catch (e) {}
    }).subscribe();
  };

  // ---------- αρχεία Εκπαιδευτικού υλικού και Forum: αντί για IndexedDB του browser, κοινή αποθήκη (Supabase Storage + kv)
  var FCACHE = 'octo-files', fmem = {};
  var fpath = function (db, st, k) { return db + '/' + st + '/' + encodeURIComponent(String(k)); };
  var fGet = function (path) {
    if (fmem[path]) return fmem[path];
    var url = 'https://octo-files.local/' + path;
    var net = function () { return sb.storage.from('files').download(path).then(function (r) { if (r.error || !r.data) return undefined; try { caches.open(FCACHE).then(function (C) { C.put(url, new Response(r.data, { headers: { 'Content-Type': r.data.type || 'application/octet-stream' } })); }); } catch (e) {} return r.data; }); };
    fmem[path] = (window.caches ? caches.open(FCACHE).then(function (C) { return C.match(url); }).then(function (m) { return m ? m.blob() : net(); }, net) : net()).catch(function () { delete fmem[path]; return undefined; });
    return fmem[path];
  };
  var fPut = function (path, blob) { fmem[path] = Promise.resolve(blob); return sb.storage.from('files').upload(path, blob, { upsert: true, contentType: blob.type || 'application/octet-stream' }).then(function (r) { if (r.error) { delete fmem[path]; throw r.error; } }); };
  var fDel = function (path) { delete fmem[path]; try { caches.open(FCACHE).then(function (C) { C.delete('https://octo-files.local/' + path); }); } catch (e) {} return sb.storage.from('files').remove([path]).then(function () {}); };
  var isBlob = function (v) { return v && typeof v === 'object' && typeof v.size === 'number' && typeof v.slice === 'function'; };
  var SHIM = { octo_edu: ['meta', 'files'], octo_forum: ['ph'] };
  var fakeDB = function (name) {
    var stores = SHIM[name];
    return { name: name, version: 1, objectStoreNames: { contains: function (n) { return stores.indexOf(n) !== -1; }, length: stores.length }, createObjectStore: function () { return {}; }, close: function () {},
      transaction: function (st, mode) {
        var ops = [], t = { oncomplete: null, onerror: null, onabort: null, error: null, mode: mode || 'readonly' };
        var mk = function (fn) { var rq = { result: undefined, error: null, onsuccess: null, onerror: null }; ops.push(function () { return fn().then(function (v) { rq.result = v; if (rq.onsuccess) rq.onsuccess({ target: rq }); }, function (e) { rq.error = e; if (rq.onerror) rq.onerror({ target: rq }); throw e; }); }); return rq; };
        t.objectStore = function (sn) {
          var kvk = function (k) { return '__idb:' + name + '/' + sn + '/' + k; };
          return {
            get: function (k) { return mk(function () { var j = X[kvk(k)]; if (j !== undefined) return Promise.resolve(j && j.__blob ? fGet(fpath(name, sn, k)) : j); return Promise.resolve(undefined); }); },
            put: function (v, k) { return mk(function () { if (isBlob(v)) return fPut(fpath(name, sn, k), v).then(function () { setX(kvk(k), { __blob: 1, type: v.type || '', size: v.size }); flushNow(); return k; }); setX(kvk(k), JSON.parse(JSON.stringify(v))); return Promise.resolve(k); }); },
            delete: function (k) { return mk(function () { var j = X[kvk(k)]; setX(kvk(k), undefined); return (j && j.__blob ? fDel(fpath(name, sn, k)) : Promise.resolve()); }); }
          };
        };
        setTimeout(function () { var p = Promise.resolve(); ops.forEach(function (op) { p = p.then(op); }); p.then(function () { if (t.oncomplete) t.oncomplete({ target: t }); }, function (e) { console.error(e); t.error = e; if (t.onerror) t.onerror({ target: t }); else if (t.onabort) t.onabort({ target: t }); }); }, 0);
        return t;
      } };
  };
  try { var IDBO = indexedDB.open.bind(indexedDB); indexedDB.open = function (name, ver) { if (!SHIM[name]) return IDBO(name, ver); var rq = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null }; var go = function () { rq.result = fakeDB(name); if (rq.onsuccess) rq.onsuccess({ target: rq }); }; (READY ? READY.then(go) : setTimeout(go, 0)); return rq; }; } catch (e) {}
  var READY = null;

  // ---------- στίγματα: ίδιο περιβάλλον με την κοινή αποθήκη (claude.use('db')) πάνω στον πίνακα pins
  var pinsDb = function () {
    var subs = [], rows = [];
    var snap = function () { var docs = rows.map(function (x) { return { id: String(x.sid), exists: true, data: function () { return x; }, metadata: {} }; }); return { docs: docs, size: docs.length, empty: !docs.length, docChanges: function () { return []; }, metadata: {} }; };
    var reload = function () { return sb.from('pins').select('*').then(function (r) { if (!r.error) { rows = r.data || []; subs.forEach(function (f) { try { f(snap()); } catch (e) {} }); } }); };
    var started = false, start = function () { if (started) return; started = true; reload(); sb.channel('octo-pins').on('postgres_changes', { event: '*', schema: 'public', table: 'pins' }, function () { reload(); }).subscribe(); };
    var db = { collection: function (c) { return { onSnapshot: function (n) { subs.push(n); start(); if (rows.length) setTimeout(function () { n(snap()); }, 0); return function () { subs = subs.filter(function (f) { return f !== n; }); }; }, doc: function (id) { return db.doc(c + '/' + id); } }; },
      doc: function (p) { return { set: function (d) { var x = Object.assign({}, d); delete x.local; x.sid = String(x.sid); return sb.from('pins').upsert(x).then(function (r) { if (r.error) throw r.error; }); } }; } };
    return db;
  };
  var DL = { save: function (o) { return new Promise(function (ok) { var d = o.data, b = d instanceof Blob ? d : new Blob([d], { type: (o.mimeType || 'text/plain') + ';charset=utf-8' }); var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = o.filename || 'arxeio.txt'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); ok(); }, 500); }); } };
  var PDB = null; window.claude = { use: function (n) { if (n === 'downloads') return Promise.resolve(DL); if (n !== 'db') return Promise.resolve(null); PDB = PDB || pinsDb(); return Promise.resolve(PDB); } };

  // ---------- εκκίνηση
  var readyOk; READY = new Promise(function (r) { readyOk = r; });
  wait('Φόρτωση…');
  sb.auth.getSession().then(function (r) {
    SES = r.data && r.data.session; if (!SES) return toLogin();
    sb.auth.onAuthStateChange(function (ev, s) { if (s) SES = s; if (ev === 'SIGNED_OUT') toLogin('out'); });
    var pq = sb.from('profiles').select('name,role,office,active').eq('id', SES.user.id).maybeSingle();
    var kq = sb.rpc('octo_data_key', { v: CFG.ver });
    return Promise.all([pq, kq, loadKV()]).then(function (res) {   // παράλληλα: λιγότερη αναμονή σε κάθε αλλαγή σελίδας
      var p = res[0], k = res[1];
      if (p.error) throw p.error; if (!p.data || !p.data.active) { return sb.auth.signOut().then(function () { toLogin('noaccess'); return null; }); }
      ME = p.data;
      if (k.error || !k.data) throw (k.error || new Error('no key'));
      return crypto.subtle.importKey('raw', b64d(k.data), 'AES-GCM', false, ['decrypt']).then(function (key) { KEY = key; return true; });
    }).then(function (go) {
      if (!go) return;
      return Promise.resolve().then(function () {
        G.me = ME.name; delete G.loggedOut; delete G.idleOut;
        Object.keys(LSYNC).forEach(function (k) { var v = X['__ls:' + k]; if (typeof v === 'string') { try { setI.call(LS, k, v); } catch (e) {} } });
        readyOk();
        writeLocal(); saveCache(); live();
        try { setI.call(LS, 'octo_lastact', String(Date.now())); } catch (e) {}
        return getEnc('idx');
      }).then(function (ab) {
        var IDX = JSON.parse(txt(ab)), mem = {}, of = window.fetch.bind(window), here = location.href.split('#')[0];
        window.fetch = function (u, o) { var s = typeof u === 'string' ? u : (u && u.url) || ''; if (PAGE && s.split('#')[0] === here) return Promise.resolve(new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })); var m = s.match(/\/_blob\/([0-9a-f]{32})/); if (m && IDX.data[m[1]]) { if (!mem[m[1]]) mem[m[1]] = getEnc(IDX.data[m[1]]).then(txt); return mem[m[1]].then(function (t) { return new Response(t, { status: 200, headers: { 'Content-Type': 'text/plain' } }); }); } return of(u, o); };
        if (!IDX.boards[BOARD]) throw new Error('board ' + BOARD);
        return getEnc(IDX.boards[BOARD]).then(function (bb) {
          var B = JSON.parse(txt(bb)), ids = Object.keys(B.imgs || {});
          return Promise.all(ids.map(function (id) { return getEnc(B.imgs[id][0]).then(function (ab) { return [id, URL.createObjectURL(new Blob([ab], { type: B.imgs[id][1] }))]; }); })).then(function (pairs) {
            var body = B.body; pairs.forEach(function (p) { body = body.split('/_blob/' + p[0]).join(p[1]); });
            PAGE = '<!doctype html><html lang="el"><head><meta charset="utf-8"></head><body>' + body + '</body></html>';
            document.body.insertAdjacentHTML('afterbegin', body);
            var sc = document.createElement('script'); sc.src = 'support.js'; document.body.appendChild(sc);
            reveal();
          });
        });
      });
    });
  }).catch(function (e) { console.error(e); wait('Η φόρτωση απέτυχε. Ανανέωσε τη σελίδα· αν συνεχίζει, ενημέρωσε τον διαχειριστή.'); });
})();
