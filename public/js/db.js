// ── Firestore Database Layer ──
// Wraps Firestore reads/writes. Falls back to localStorage if offline.

var DB = (function() {
  'use strict';

  var firestore = typeof db !== 'undefined' ? db : null;
  var cache = {};
  var saveTimers = {};

  // ── Saving changes, not copies (Nov 2026) ─────────────────────────────
  // Each shared document used to be written whole, from whatever copy the
  // device held. A device holding an older copy (a phone left in the
  // background) overwrote everything others had added since: on 4 Nov 2026
  // one such save deleted 22 new plots and rolled back tree counts.
  //
  // Now a save records only what THIS device changed since the copy it had
  // (`base`): set this field, add this plot, remove that task. Those changes
  // are applied to the server's current copy inside a transaction, so other
  // people's changes stay. Pending changes are kept on the device until the
  // server has them, so work done without signal is sent when the app is
  // next online, as before - and an offline device can no longer push a
  // whole old copy over the server.
  //
  // A path step is a key, or {id} for an element of a list whose elements
  // all carry a unique id (plots, farms, tasks…). Lists without ids are
  // merged as a multiset of values (an edited element = one out, one in);
  // lists of numbers or coordinates (outlines) are replaced whole.
  var base = {};                 // key -> copy this device's changes are measured from
  var queue = {};                // key -> [{ ops, seq }]
  var busy = {}, retryT = {}, seqN = 0, waiters = [], single = {};
  // Which copy a module's object came from: each object the layer hands
  // out is remembered with a copy of itself, so a module that keeps that
  // object and saves it later is measured from what IT was given - not
  // from a newer copy another screen read meanwhile.
  var handed = (typeof WeakMap === 'function') ? new WeakMap() : null;
  function _hand(key, obj) {
    if (handed && obj && typeof obj === 'object' && !handed.has(obj)) handed.set(obj, { key: key, base: _clone(obj) });
    return obj;
  }
  var QKEY = 'shorashim-pending-changes';
  function _clone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }
  function _isObj(x) { return x != null && typeof x === 'object' && !Array.isArray(x); }
  function _eq(a, b) {
    if (a === b) return true;
    if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) if (!_eq(a[i], b[i])) return false;
      return true;
    }
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (var j = 0; j < ka.length; j++) if (!Object.prototype.hasOwnProperty.call(b, ka[j]) || !_eq(a[ka[j]], b[ka[j]])) return false;
    return true;
  }
  // stable text of a value, key order ignored (Firestore returns map keys
  // in its own order)
  function _key(v) {
    return JSON.stringify(v, function (k, x) {
      if (_isObj(x)) { var o = {}; Object.keys(x).sort().forEach(function (kk) { o[kk] = x[kk]; }); return o; }
      return x;
    });
  }
  function _idList(a) {
    if (!Array.isArray(a) || !a.length) return false;
    var seen = {};
    for (var i = 0; i < a.length; i++) {
      var e = a[i];
      if (!_isObj(e) || e.id == null || e.id === '' || typeof e.id === 'object') return false;
      var k = String(e.id); if (seen[k]) return false; seen[k] = 1;
    }
    return true;
  }
  // outlines and other geometry: points ({lat,lng}, {x,y}) or nested
  // arrays. Replaced whole - merging two edits of one outline point by point
  // would draw nonsense. Lists of plain numbers or strings are not geometry.
  function _geomList(a) {
    return a.some(function (e) {
      return Array.isArray(e) || (_isObj(e) && ('lat' in e || 'lng' in e || ('x' in e && 'y' in e)));
    });
  }
  function _idStep(st) { return _isObj(st) && st.id !== undefined; }
  // changes that turn b into l
  function _diff(b, l, path, out) {
    if (_eq(b, l)) return out;
    if (_isObj(b) && _isObj(l)) {
      Object.keys(b).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(l, k)) out.push({ op: 'del', path: path.concat([k]) }); });
      Object.keys(l).forEach(function (k) {
        if (!Object.prototype.hasOwnProperty.call(b, k)) out.push({ op: 'set', path: path.concat([k]), v: _clone(l[k]) });
        else _diff(b[k], l[k], path.concat([k]), out);
      });
      return out;
    }
    if (Array.isArray(b) && Array.isArray(l)) {
      var bi = !b.length || _idList(b), li = !l.length || _idList(l);
      if (bi && li && (b.length || l.length) && (_idList(b) || _idList(l))) {
        var mb = {}, ml = {};
        b.forEach(function (e) { mb[String(e.id)] = e; });
        l.forEach(function (e) { ml[String(e.id)] = e; });
        b.forEach(function (e) { if (!ml[String(e.id)]) out.push({ op: 'del', path: path.concat([{ id: e.id }]) }); });
        var prev = null;
        l.forEach(function (e) {
          var id = String(e.id);
          if (!mb[id]) out.push({ op: 'add', path: path, v: _clone(e), after: prev });
          else _diff(mb[id], e, path.concat([{ id: e.id }]), out);
          prev = e.id;
        });
        // the elements both have, in a new order (a drag, a sort)
        var ob = b.filter(function (e) { return ml[String(e.id)]; }).map(function (e) { return String(e.id); });
        var ol = l.filter(function (e) { return mb[String(e.id)]; }).map(function (e) { return String(e.id); });
        if (ob.join('\u0001') !== ol.join('\u0001')) out.push({ op: 'order', path: path, ids: l.map(function (e) { return e.id; }) });
        return out;
      }
      if (!_geomList(b) && !_geomList(l)) {
        // a list without ids: if nobody else touched it, it becomes this
        // device's list exactly (order included); if someone did, the two
        // are merged as a multiset - their additions stay, ours are added
        out.push({ op: 'lmerge', path: path, b: _clone(b), v: _clone(l) });
        return out;
      }
    }
    out.push({ op: 'set', path: path, v: _clone(l) });
    return out;
  }
  // apply changes to a copy of the server's document; a change whose place
  // no longer exists (someone removed that plot) is dropped
  function _apply(doc, ops) {
    var root = { v: doc };
    ops.forEach(function (o) {
      var steps = ['v'].concat(o.path), node = root, i;
      for (i = 0; i < steps.length - 1; i++) {
        var st = steps[i], nx;
        if (_idStep(st)) {
          if (!Array.isArray(node)) return;
          nx = node.find(function (e) { return _isObj(e) && String(e.id) === String(st.id); });
          if (!nx) return;
        } else {
          if (!_isObj(node)) return;
          nx = node[st];
          if (nx === undefined || nx === null) {
            if (o.op !== 'set') { if (o.op === 'add' || o.op === 'ladd' || o.op === 'lmerge') { nx = node[st] = {}; } else return; }
            else nx = node[st] = (_idStep(steps[i + 1]) ? [] : {});
          }
        }
        node = nx;
      }
      var last = steps[steps.length - 1];
      if (o.op === 'set' || o.op === 'del') {
        if (_idStep(last)) {
          if (!Array.isArray(node)) return;
          var at = node.findIndex(function (e) { return _isObj(e) && String(e.id) === String(last.id); });
          if (at < 0) return;
          if (o.op === 'del') node.splice(at, 1); else node[at] = _clone(o.v);
        } else if (_isObj(node)) {
          if (o.op === 'del') delete node[last]; else node[last] = _clone(o.v);
        }
        return;
      }
      var list = node[last];
      if (o.op === 'order') {
        if (!Array.isArray(list)) return;
        var rank = {};
        o.ids.forEach(function (id, r) { rank[String(id)] = r; });
        var known = list.filter(function (e) { return _isObj(e) && rank[String(e.id)] !== undefined; })
          .sort(function (x, y) { return rank[String(x.id)] - rank[String(y.id)]; });
        var kI = 0;
        node[last] = list.map(function (e) { return (_isObj(e) && rank[String(e.id)] !== undefined) ? known[kI++] : e; });
        return;
      }
      if (o.op === 'upsert') {
        if (list === undefined || list === null) { node[last] = _clone(o.v); return; }
        node[last] = _upsert(list, o.v);
        return;
      }
      if (o.op === 'lmerge') {
        if (list === undefined || list === null || _eq(list, o.b)) { node[last] = _clone(o.v); return; }
        if (_eq(list, o.v)) return;                       // already there
        if (!Array.isArray(list)) return;
        var cb = {}, cl = {}, val = {};
        o.b.forEach(function (e) { var k = _key(e); cb[k] = (cb[k] || 0) + 1; });
        o.v.forEach(function (e) { var k = _key(e); cl[k] = (cl[k] || 0) + 1; val[k] = e; });
        // ours removed: take that many out of the server's list
        Object.keys(cb).forEach(function (k) {
          var n = (cb[k] || 0) - (cl[k] || 0);
          for (var j = list.length - 1; j >= 0 && n > 0; j--) if (_key(list[j]) === k) { list.splice(j, 1); n--; }
        });
        // ours added: put them in, each after the element it follows here
        o.v.forEach(function (e, idx) {
          var k = _key(e);
          if ((cl[k] || 0) - (cb[k] || 0) <= 0) return;
          cl[k]--;
          var at = list.length;
          if (idx > 0) { var pk = _key(o.v[idx - 1]); for (var j = list.length - 1; j >= 0; j--) if (_key(list[j]) === pk) { at = j + 1; break; } }
          else at = 0;
          list.splice(at, 0, _clone(e));
        });
        return;
      }
      if (o.op === 'add' || o.op === 'ladd') {
        if (!Array.isArray(list)) { if (list === undefined || list === null) list = node[last] = []; else return; }
      } else if (!Array.isArray(list)) return;
      if (o.op === 'add') {
        var ex = list.findIndex(function (e) { return _isObj(e) && String(e.id) === String(o.v.id); });
        if (ex >= 0) { list[ex] = _clone(o.v); return; }
        var after = o.after == null ? -1 : list.findIndex(function (e) { return _isObj(e) && String(e.id) === String(o.after); });
        if (o.after != null && after < 0) list.push(_clone(o.v)); else list.splice(after + 1, 0, _clone(o.v));
      } else if (o.op === 'ladd') {
        for (i = 0; i < (o.n || 1); i++) list.push(_clone(o.v));
      } else if (o.op === 'lrem') {
        var k = _key(o.v), n = o.n || 1;
        for (i = list.length - 1; i >= 0 && n > 0; i--) if (_key(list[i]) === k) { list.splice(i, 1); n--; }
      }
    });
    return root.v;
  }
  // a copy saved by a device that had no copy to compare with (a new device
  // that saved before its first read came back): it may add and change,
  // but it cannot know what to remove, so it removes nothing
  function _upsert(s, v) {
    if (_isObj(s) && _isObj(v)) {
      var o = _clone(s);
      Object.keys(v).forEach(function (k) { o[k] = Object.prototype.hasOwnProperty.call(s, k) ? _upsert(s[k], v[k]) : _clone(v[k]); });
      return o;
    }
    if (Array.isArray(s) && Array.isArray(v)) {
      if (_idList(s) && (_idList(v) || !v.length)) {
        var r = _clone(s);
        v.forEach(function (e) {
          var at = r.findIndex(function (x) { return String(x.id) === String(e.id); });
          if (at >= 0) r[at] = _upsert(r[at], e); else r.push(_clone(e));
        });
        return r;
      }
      if (_geomList(s) || _geomList(v)) return _clone(v);
      var have = {}, r2 = _clone(s);
      s.forEach(function (e) { have[_key(e)] = 1; });
      v.forEach(function (e) { if (!have[_key(e)]) r2.push(_clone(e)); });
      return r2;
    }
    return _clone(v);
  }
  function _persistQueue() {
    try {
      var q = {};
      Object.keys(queue).forEach(function (k) { if (queue[k].length) q[k] = queue[k]; });
      if (Object.keys(q).length) localStorage.setItem(QKEY, JSON.stringify(q)); else localStorage.removeItem(QKEY);
    } catch (e) { console.warn('[DB] pending changes not kept on this device:', e && e.message); }
  }
  function _settle(key, upto, err) {
    waiters = waiters.filter(function (w) {
      if (w.key !== key || w.seq > upto) return true;
      if (err) w.reject(err); else w.resolve();
      return false;
    });
  }
  function _signedIn() { try { return !!(window.firebase && firebase.auth && firebase.auth().currentUser); } catch (e) { return false; } }
  // Each queued change carries an id; the ids of the last changes applied
  // are kept on the document beside the value, so a change sent twice (the
  // answer was lost, or the app closed before it could forget it) is
  // applied once.
  var APPLIED_KEEP = 200;
  function _flush(key) {
    if (!firestore || busy[key] || !queue[key] || !queue[key].length) return;
    // after a refusal, one change at a time, so one bad change does not
    // take the good ones with it
    var batch = single[key] ? queue[key].slice(0, 1) : queue[key].slice(), upto = batch[batch.length - 1].seq;
    busy[key] = true;
    var ref = firestore.collection('appData').doc(key);
    var tx;
    try {
      tx = firestore.runTransaction(function (t) {
        return t.get(ref).then(function (doc) {
          var d = doc.exists ? (doc.data() || {}) : {};
          var server = d.value !== undefined ? d.value : null;
          var applied = Array.isArray(d.applied) ? d.applied.slice() : [];
          var next = _clone(server);
          batch.forEach(function (b) {
            if (b.cid && applied.indexOf(b.cid) >= 0) return;
            next = _apply(next, b.ops);
            if (b.cid) applied.push(b.cid);
          });
          if (next === undefined || next === null) return;
          if (server !== null && _eq(next, server)) return;
          t.set(ref, { value: _clone(next), applied: applied.slice(-APPLIED_KEEP), updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
        });
      });
    } catch (e) { tx = Promise.reject(e); }
    tx.then(function () {
      busy[key] = false;
      queue[key] = (queue[key] || []).filter(function (b) { return b.seq > upto; });
      _persistQueue();
      _settle(key, upto, null);
      console.log('Firestore saved: ' + key);
      if (queue[key].length) _flush(key); else single[key] = false;
    }, function (err) {
      busy[key] = false;
      var code = String((err && (err.code || err.message)) || '');
      console.error('Firestore write FAILED for ' + key + ':', err);
      // refused for good (not allowed, bad data): drop it and say so - a
      // write the old way would have failed the same
      var msg = String((err && err.message) || '');
      if ((/permission-denied/.test(code) && _signedIn()) || /invalid-argument/.test(code) || /too large|exceeds the maximum/i.test(msg)) {
        if (batch.length > 1) { single[key] = true; _flush(key); return; }   // find the one that is refused
        queue[key] = (queue[key] || []).filter(function (b) { return b.seq > upto; });
        _persistQueue();
        _settle(key, upto, err);
        // what this device holds now includes a change the server refused:
        // measure the next save from the server's copy again
        delete base[key];
        if (typeof showToast === 'function') showToast('❌ Firestore: ' + (err && err.message || err));
        if (queue[key].length) _flush(key); else single[key] = false;
        return;
      }
      clearTimeout(retryT[key]);                                 // offline, not signed in yet, contention
      retryT[key] = setTimeout(function () { _flush(key); }, 5000);
    });
  }
  // record this device's change; returns its sequence number
  function _cid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }
  function _queueChange(key, clean, obj) {
    var h = (handed && obj && typeof obj === 'object') ? handed.get(obj) : null;
    var b = (h && h.key === key) ? h.base : base[key];
    var ops = (b === undefined) ? [{ op: 'upsert', path: [], v: _clone(clean) }] : _diff(b, clean, [], []);
    base[key] = _clone(clean);
    if (h && h.key === key) h.base = _clone(clean);
    var seq = ++seqN;
    var q = queue[key] || (queue[key] = []);
    if (!ops.length) {
      // nothing new; "saved" once everything before it has landed
      if (q.length) q.push({ ops: [], seq: seq, cid: _cid() });
      else setTimeout(function () { _settleOne(key, seq); }, 0);
      return seq;
    }
    q.push({ ops: ops, seq: seq, cid: _cid() });
    _persistQueue();
    _flush(key);
    return seq;
  }
  function _settleOne(key, seq) {
    waiters = waiters.filter(function (w) { if (w.key === key && w.seq === seq) { w.resolve(); return false; } return true; });
  }
  // The copy a change is measured from is the last one the app was handed
  // (a load, a fresh read, a realtime update) or saved itself. Changes of
  // ours still on the way are not lost when a newer copy arrives without
  // them: they stay in the queue and are applied on top of it.
  function _setBase(key, v) {
    if (v === undefined || v === null) return;
    base[key] = _clone(v);
  }
  // changes left from an earlier session (no signal, app closed)
  (function resume() {
    try {
      var q = JSON.parse(localStorage.getItem(QKEY) || 'null');
      if (!q) return;
      Object.keys(q).forEach(function (k) {
        queue[k] = (q[k] || []).map(function (b) { return { ops: b.ops || [], seq: ++seqN, cid: b.cid || null }; });
      });
    } catch (e) {}
    var go = function () { Object.keys(queue).forEach(_flush); };
    setTimeout(go, 3000);
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('online', go);
    try { if (window.firebase && firebase.auth) firebase.auth().onAuthStateChanged(function (u) { if (u) setTimeout(go, 500); }); } catch (e) {}
  })();

  // Debounce saves to avoid hammering Firestore
  function debouncedSave(key, data, delayMs) {
    if (saveTimers[key]) clearTimeout(saveTimers[key]);
    saveTimers[key] = setTimeout(function() {
      _writeFirestore(key, data);
    }, delayMs || 1000);
  }

  // appData/shorashim-users: only admin writes it directly (firestore.rules).
  // Anyone else's copy goes to the usersPatch function, which keeps only
  // the changes that person may make (own profile fields; leave balances
  // and schedules for operators) and writes them on the server.
  function _usersViaServer(key) {
    if (key !== 'shorashim-users') return false;
    var u = window.currentUser || {};
    return !(u.role === 'admin' || window.__viewAsAdmin);
  }
  function _usersPatch(clean) {
    if (!window.firebase || !firebase.app().functions) return Promise.reject(new Error('functions'));
    return firebase.app().functions('us-central1').httpsCallable('usersPatch', { timeout: 60000 })({ value: clean }).then(function(r) {
      var x = (r && r.data) || {};
      if (x.rejected && x.rejected.length) console.warn('[users] not allowed, kept as on the server:', x.rejected);
      return x;
    });
  }

  function _writeFirestore(key, data) {
    if (!firestore) return;
    if (_usersViaServer(key)) {
      _usersPatch(JSON.parse(JSON.stringify(data))).catch(function(err) {
        console.error('usersPatch FAILED:', err);
        if (typeof showToast === 'function') showToast('❌ ' + (err && err.message || err));
      });
      return;
    }
    // Firestore rejects undefined values — strip them
    var clean = JSON.parse(JSON.stringify(data));
    return _queueChange(key, clean, data);
  }

  // Save: writes to localStorage immediately + Firestore debounced
  function save(key, data) {
    var json = JSON.stringify(data);
    localStorage.setItem(key, json);
    cache[key] = data;
    // Write to Firestore immediately for critical data, debounced for others
    _writeFirestore(key, data);
  }

  // Save and report the outcome: resolves once Firestore accepted the write,
  // rejects with the Firestore error (e.g. permission-denied). For screens
  // that show a real "saved ✓" state instead of assuming success.
  function saveAsync(key, data) {
    var clean = JSON.parse(JSON.stringify(data));
    try { localStorage.setItem(key, JSON.stringify(clean)); } catch (e) {}
    cache[key] = clean;
    if (!firestore) return Promise.reject(new Error('offline-no-firestore'));
    if (_usersViaServer(key)) return _usersPatch(clean);
    return new Promise(function (resolve, reject) {
      var seq = _queueChange(key, clean, data);
      waiters.push({ key: key, seq: seq, resolve: resolve, reject: reject });
    });
  }

  // Load: tries cache first, then Firestore, falls back to localStorage
  function load(key, callback) {
    // Return cached value immediately if available
    if (cache[key] !== undefined) {
      callback(_hand(key, cache[key]));
      return;
    }

    // Try localStorage first for instant UI
    var local = localStorage.getItem(key);
    if (local) {
      try {
        cache[key] = JSON.parse(local);
        if (base[key] === undefined) _setBase(key, cache[key]);
        callback(_hand(key, cache[key]));
      } catch(e) {
        callback(null);
      }
    }

    // Then try Firestore for latest data
    if (!firestore) {
      if (!local) callback(null);
      return;
    }

    firestore.collection('appData').doc(key).get()
      .then(function(doc) {
        if (doc.exists && doc.data().value !== undefined) {
          var firestoreData = doc.data().value;
          cache[key] = firestoreData;
          _setBase(key, firestoreData);
          localStorage.setItem(key, JSON.stringify(firestoreData));
          callback(_hand(key, firestoreData));
        } else if (!local) {
          callback(null);
        }
      })
      .catch(function(err) {
        console.warn('Firestore read error for ' + key + ':', err);
        if (!local) callback(null);
      });
  }

  // Load with promise
  function loadAsync(key) {
    return new Promise(function(resolve) {
      load(key, resolve);
    });
  }

  // Fresh load: bypasses the in-memory cache and localStorage and reads
  // Firestore directly. Used by the login flow — a device that loaded the
  // users list before an admin added a new user would otherwise keep
  // resolving with the stale cached copy and lock that user out. Updates
  // cache + localStorage on success; falls back to the normal (cached)
  // load only if Firestore is unreachable.
  function loadFresh(key) {
    // { source: 'server' } is the important part: enablePersistence is on,
    // and a plain get() silently serves Firestore's OWN offline cache when
    // the server is slow/unreachable — so the old loadFresh only bypassed
    // the app's cache, not Firestore's, and a device on a flaky connection
    // could keep resolving a stale users list ("admin added me but I'm
    // still locked out"). Server-only get rejects when offline, and only
    // then do we deliberately fall back to cached data.
    function _resolveDoc(doc, resolve) {
      if (doc.exists && doc.data().value !== undefined) {
        var data = doc.data().value;
        cache[key] = data;
        _setBase(key, data);
        try { localStorage.setItem(key, JSON.stringify(data)); } catch(e) {}
        resolve(_hand(key, data));
      } else {
        resolve(null);
      }
    }
    return new Promise(function(resolve) {
      if (!firestore) { load(key, resolve); return; }
      firestore.collection('appData').doc(key).get({ source: 'server' })
        .then(function(doc) { _resolveDoc(doc, resolve); })
        .catch(function(err) {
          console.warn('Firestore server read failed for ' + key + ', falling back to cache:', err && err.message);
          firestore.collection('appData').doc(key).get()
            .then(function(doc) { _resolveDoc(doc, resolve); })
            .catch(function(err2) {
              console.warn('Firestore fresh read error for ' + key + ':', err2);
              load(key, resolve);
            });
        });
    });
  }

  // One read of the SERVER copy, with the outcome spelled out:
  //   { ok:true,  exists:true,  data }        the server has it
  //   { ok:true,  exists:false, data:null }   the server has nothing here
  //   { ok:false, error, data:<cached|null> }  we could not ask — this says
  //                                            NOTHING about what is stored
  // load() cannot express that. It calls back once or twice depending on
  // whether this browser happened to hold a local copy, and callers that
  // counted callbacks read a fresh browser's single, correct answer as "no
  // answer": maintenance waited out an 8-second timer on every new device,
  // every Incognito window and every browser whose storage was cleared, then
  // announced that the projects could not be loaded.
  function read(key) {
    return new Promise(function(resolve) {
      var local = null;
      try { var s = localStorage.getItem(key); if (s) local = JSON.parse(s); } catch (e) {}
      if (!firestore) { resolve({ ok: false, exists: false, data: local, error: 'no-firestore' }); return; }
      firestore.collection('appData').doc(key).get({ source: 'server' })
        .then(function(doc) {
          if (doc.exists && doc.data().value !== undefined) {
            var data = doc.data().value;
            cache[key] = data;
            _setBase(key, data);
            try { localStorage.setItem(key, JSON.stringify(data)); } catch (e) {}
            resolve({ ok: true, exists: true, data: _hand(key, data) });
          } else {
            resolve({ ok: true, exists: false, data: null });
          }
        })
        .catch(function(err) {
          var code = (err && (err.code || err.message)) || 'error';
          console.warn('[DB] server read of ' + key + ' failed (' + code + ') \u2014 not treating as empty');
          resolve({ ok: false, exists: false, data: cache[key] !== undefined ? cache[key] : local, error: code });
        });
    });
  }

  // Delete a key
  function remove(key) {
    localStorage.removeItem(key);
    delete cache[key];
    delete base[key];
    if (queue[key] && queue[key].length) { queue[key] = []; _persistQueue(); }
    if (firestore) {
      firestore.collection('appData').doc(key).delete()
        .catch(function(err) { console.warn('Firestore delete error:', err); });
    }
  }

  // Listen for realtime changes from other devices
  function listen(key, callback) {
    if (!firestore) return;
    firestore.collection('appData').doc(key).onSnapshot(function(doc) {
      if (doc.exists && doc.data().value !== undefined) {
        var data = doc.data().value;
        _setBase(key, data);
        cache[key] = data;
        localStorage.setItem(key, JSON.stringify(data));
        callback(_hand(key, data));
      }
    }, function(err) {
      console.warn('Firestore listen error for ' + key + ':', err);
    });
  }

  return {
    save: save,
    saveAsync: saveAsync,
    load: load,
    loadAsync: loadAsync,
    loadFresh: loadFresh,
    read: read,
    remove: remove,
    listen: listen,
    pending: function () { var n = 0; Object.keys(queue).forEach(function (k) { n += queue[k].length; }); return n; },
    _diff: _diff, _apply: _apply
  };
})();
