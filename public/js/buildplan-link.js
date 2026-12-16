/* buildplan-link.js — maintenance link, catalogue editor, outputs, work stages, boot
 * ------------------------------------------------------------------
 * Part of the BuildPlan module, split out of the former single
 * buildplan.js (3864 lines). Load order is fixed and enforced in
 * index.html and sw.js:
 *
 *   core → geom → draw → map → ui → link
 *
 * Shared state and any function called across file boundaries live on
 * the internals bag `BuildPlanInternals` (`BP` inside each file).
 * Names used only within one file stay plain closure vars, exactly as
 * before. No behaviour changed in this split — only where the code
 * lives. Every cross-file reference is a runtime call or a property
 * read, never a load-time value, so the load order above is the only
 * ordering constraint.
 */
(function (BP) {
  'use strict';
  // ══════════════════════════════════════════════════════════════════
  //  MAINTENANCE LINK
  // ══════════════════════════════════════════════════════════════════
  // A shed is not a department of its own — it is a maintenance job that
  // happens to have a 3D model. The takeoff becomes the material lines of a
  // maintenance project, where markup, VAT, labour, shipping and invoicing
  // already work; buildplan does not reimplement any of that.
  BP.linkPanel = function linkPanel(p) {
    var host = document.getElementById('bpLink');
    if (!host || typeof Maintenance === 'undefined') return;
    Maintenance.loadProjects().then(function (list) {
      var opts = '<option value="">' + BP.tt('— בחר פרויקט תחזוקה —', '— เลือก —', '— اختر —') + '</option>';
      (list || []).forEach(function (mp) {
        opts += '<option value="' + mp.id + '"' + (p.maintId === mp.id ? ' selected' : '') + '>' +
          BP.esc(mp.name) + (mp.client ? ' \u00b7 ' + BP.esc(mp.client) : '') + '</option>';
      });
      var linked = p.maintId ? (list || []).filter(function (mp) { return mp.id === p.maintId; })[0] : null;
      host.innerHTML =
        (linked
          ? '<div class="bp-tot"><span>\ud83d\udd17 ' + BP.tt('מקושר ל', 'เชื่อมกับ', 'مرتبط بـ') +
            '</span><strong>' + BP.esc(linked.name) + '</strong></div>' +
            '<div class="bp-tot" style="border:none;"><span>' +
              BP.tt('שורות חומרים בפרויקט', 'รายการวัสดุ', 'بنود المواد') + '</span><strong>' +
              ((linked.materials || []).length) + '</strong></div>'
          : '<div style="font-size:.82rem;color:var(--text-muted,#999);margin-bottom:6px;">' +
            BP.tt('הפרויקט לא מקושר לפרויקט תחזוקה. הקישור מעביר את כתב הכמויות לתמחור, הזמנות וחשבוניות.',
               'ยังไม่เชื่อมกับโครงการซ่อมบำรุง', 'غير مرتبط بمشروع صيانة') + '</div>') +
        '<select class="bp-in" id="bpMaintSel" style="margin-bottom:6px;">' + opts + '</select>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
          '<button class="bp-btn" onclick="BuildPlan.pushToMaint(' + p.id + ')">\u2b06 ' +
            BP.tt('העבר כתב כמויות', 'ส่งรายการวัสดุ', 'إرسال الكميات') + '</button>' +
          '<button class="bp-btn ghost" onclick="BuildPlan.newMaint(' + p.id + ')">\u2795 ' +
            BP.tt('צור פרויקט תחזוקה', 'สร้างโครงการ', 'إنشاء مشروع') + '</button>' +
          (linked ? '<button class="bp-btn ghost" onclick="BuildPlan.openMaint(' + linked.id + ')">\ud83d\udd27 ' +
            BP.tt('פתח בתחזוקה', 'เปิด', 'فتح') + '</button>' : '') +
        '</div>';
    });
  };

  // A print-safe illustration to travel with the quantities: theme
  // variables resolved to literal colours, because the quote opens in a
  // window with none of the app's CSS.
  function illustrationFor(p) {
    var parts = [];
    if (p.hasStruct !== false && p.type !== 'slab') parts.push(BP.svg(p));
    else if (p.type === 'slab') parts.push(BP.svg(p));
    if (typeof Gates !== 'undefined') {
      (p.gates || []).forEach(function (g) {
        parts.push(Gates.svg(g, { print: true }));
        // The section goes on the quote only when it says something the
        // elevation cannot: which way a horn points, or what is in the
        // foundation. Otherwise it is a second picture of the same gate.
        if (g.horns || (g.rebar && g.rebar.show)) {
          parts.push(Gates.detailSvg(g, { print: true }));
        }
      });
    }
    if (typeof LivingUnit !== 'undefined' && p.living && p.living.people) {
      parts.push(LivingUnit.svg(p.living, { print: true }));
    }
    return parts.join('')
      .replace(/var\(--primary,#2d6a4f\)/g, '#2d6a4f')
      .replace(/var\(--accent,#ff9f43\)/g, '#e07b00')
      .replace(/var\(--water,#4fc3f7\)/g, '#1565c0')
      .replace(/var\(--text-muted,#[0-9a-f]+\)/g, '#777')
      .replace(/var\(--text,#[0-9a-f]+\)/g, '#222')
      .replace(/var\(--surface[a-z-]*,#[0-9a-f]+\)/g, '#fff');
  }

  function takeoffLines(p) {
    return BP.takeoff(p).map(function (r) {
      return { name: r.name, qty: BP.n1(r.qty), unit: r.unit,
               price: BP.linePrice(r), note: r.note };
    });
  }

  function pushToMaint(id) {
    var p = BP.projById(id);
    var sel = document.getElementById('bpMaintSel');
    if (!p || !sel) return;
    var mid = Number(sel.value) || 0;
    if (!mid) { BP.toast('\u26a0\ufe0f ' + BP.tt('בחר פרויקט תחזוקה', 'เลือกโครงการ', 'اختر مشروعاً')); return; }
    if (typeof Maintenance === 'undefined') {
      BP.toast('\u26a0\ufe0f ' + BP.tt('מודול התחזוקה לא נטען', 'โมดูลไม่พร้อม', 'الوحدة غير محمّلة'));
      return;
    }
    Maintenance.importTakeoff(mid, p.id, p.name, takeoffLines(p), illustrationFor(p))
      .then(function (okd) {
      if (!okd) { BP.toast('\u26a0\ufe0f ' + BP.tt('הפרויקט לא נמצא', 'ไม่พบ', 'غير موجود')); return; }
      p.maintId = mid;
      var opt = sel.options[sel.selectedIndex];
      p.maintName = opt ? opt.text : '';
      BP.saveP();
      BP.toast('\u2705 ' + BP.tt('כתב הכמויות הועבר', 'ส่งแล้ว', 'تم الإرسال'));
      BP.linkPanel(p);
    });
  }

  function newMaint(id) {
    var p = BP.projById(id);
    if (!p || typeof Maintenance === 'undefined') return;
    Maintenance.createFromBuild(p.id, p.name, p.client, takeoffLines(p), illustrationFor(p))
      .then(function (mid) {
      p.maintId = mid;
      p.maintName = p.name;
      BP.saveP();
      BP.toast('\u2705 ' + BP.tt('נוצר פרויקט תחזוקה', 'สร้างแล้ว', 'تم الإنشاء'));
      BP.linkPanel(p);
    });
  }

  function openMaint(mid) {
    if (typeof Maintenance === 'undefined') return;
    BP.close();
    Maintenance.showDetail(mid);
  }

  function zoomTo(id) {
    var p = BP.projById(id), m = BP.map();
    if (!p || !m || p.footprint.length < 3) return;
    if (window.MapAccess && MapAccess.goToMap) MapAccess.goToMap(); else BP.close();
    var ring = p.footprint.map(function (pt) { return [pt.lat, pt.lng]; });
    // After the tab switch Leaflet needs a beat to re-measure before the
    // bounds mean anything.
    setTimeout(function () {
      m.invalidateSize();
      // A 5x5 m slab would otherwise fit to the map's maximum, past the
      // level Esri publishes. Stop one below so the tiles are always real.
      m.fitBounds(ring, { padding: [40, 40], maxZoom: 18 });
    }, 80);
    // A brief pulse: after a zoom the eye needs telling which of several
    // orange outlines is the one that was just asked for.
    var hl = L.polygon(ring, { color: '#2ecc71', weight: 4, fill: false }).addTo(m);
    hl.bringToFront();
    var n = 0;
    var iv = setInterval(function () {
      n++;
      hl.setStyle({ opacity: n % 2 ? 0.15 : 1 });
      if (n > 5) { clearInterval(iv); m.removeLayer(hl); }
    }, 320);
  }

  // Fit the typed rectangle to the traced area, keeping the current
  // proportion — a first guess at dimensions from real ground.
  function useFootprint(id) {
    var p = BP.projById(id);
    if (!p || !(p.footprintArea > 0)) return;
    var ratio = p.dims.length / Math.max(p.dims.span, 0.01);
    p.dims.span = Math.sqrt(p.footprintArea / ratio);
    p.dims.length = p.dims.span * ratio;
    BP.saveP();
    BP.toast('\u2705 ' + BP.n1(p.dims.span) + ' \u00d7 ' + BP.n1(p.dims.length) + ' m');
    BP.open(id);
  }

  function _set(id, k, v) { var p = BP.projById(id); if (p) p[k] = v; }

  // Component inclusion changes what the whole takeoff means, so it saves
  // and repaints rather than being nudged in place.
  function _comp(id, k, v) {
    var p = BP.projById(id);
    if (!p) return;
    p[k] = !!v;
    BP.saveP();
    BP.open(id);
  }
  var BOOL = { walls: 1, gutter: 1, footings: 1, fence: 1,
               haunch: 1, taper: 1, bracing: 1, door: 1,
               mapGround: 1, callouts: 1, shadows: 1, dims: 1, colExisting: 1, roofShow: 1 };
  var TEXT = { surface: 1, roofType: 1, wallMode: 1, roofClad: 1, wallClad: 1, rafterType: 1, scaleRef: 1,
               colProfile: 1, rafterProfile: 1, purlinProfile: 1, girtProfile: 1,
               braceType: 1, haunchProfile: 1,
               trussBotProfile: 1, trussWebProfile: 1, girderProfile: 1,
               roofClad: 1, wallClad: 1 };
  // Numbers only nudge the model, so the viewer is updated in place and the
  // sheet is left alone — a full repaint on every slider tick would rebuild
  // the canvas 60 times a second and lose the camera angle mid-drag.
  var _num = null;

  // Drag: update the model and the derived readouts only. No repaint, so
  // focus, scroll position and the camera all survive, and the slider keeps
  // up with the pointer.
  function _live(id, k, v) {
    var p = BP.projById(id);
    if (!p) return;
    p.dims[k] = Number(v) || 0;
    var nEl = document.getElementById('n_' + k), rEl = document.getElementById('r_' + k),
        vEl = document.getElementById('v_' + k);
    if (nEl && nEl.value !== String(v)) nEl.value = v;
    if (rEl && rEl.value !== String(v)) rEl.value = v;
    if (vEl) vEl.textContent = v;
    if (BP._v3d) BP._v3d.nudge(BP.model3d(p));
    BP.refreshReadouts(p);
    // The legend carries quantities straight off the takeoff, so leaving it
    // out of the live update let the model and the legend disagree while a
    // slider was moving — the 3D showing one pitch and the item list the
    // previous one, in the same view.
    BP.legendPanel(p);
    // Persist on a trailing timer, independent of the `change` event.
    if (_liveSave) clearTimeout(_liveSave);
    _liveSave = setTimeout(function () { BP.saveP(); }, 700);
  }
  var _liveSave = null;

  // Release: persist, and repaint once so anything structural (new controls
  // appearing, the takeoff, the callouts) catches up.
  // Releasing a slider used to repaint the entire sheet, which tore down and
  // rebuilt the canvas — that flash IS the jump. A number never changes
  // which controls exist, so nothing needs re-rendering: save it, and patch
  // the handful of places that display derived values.
  function _commit(id, k, v) {
    var p = BP.projById(id);
    if (!p) return;
    p.dims[k] = Number(v) || 0;
    if (_liveSave) { clearTimeout(_liveSave); _liveSave = null; }
    BP.saveP();
    refreshDerived(p);
  }

  // Everything on the design tab that is computed rather than typed.
  // Updated in place so the DOM the user is touching is never replaced.
  function refreshDerived(p) {
    BP.refreshReadouts(p);
    BP.legendPanel(p);
    // Utilisation badges depend on spans, spacing and wind — keep them live.
    var sr = document.getElementById('bpSecRows');
    if (sr && BP.secRowsHtml) sr.innerHTML = BP.secRowsHtml(p);
    if (BP._v3d) {
      var g = BP._v3d.isHidden ? null : null;
      void g;
    }
    // the bay-fit warning
    var warn = document.getElementById('bpBayWarn');
    if (warn && p.type !== 'slab') {
      var gg = BP.geom(p.dims);
      warn.innerHTML = (Math.abs(gg.actualBay - p.dims.bay) > 0.05)
        ? '\u26a0\ufe0f ' + BP.tt('המרווח הותאם ל-', 'ปรับระยะเป็น ', 'تم ضبط التباعد إلى ') +
          BP.n1(gg.actualBay) + ' m ' +
          BP.tt('כדי לחלק את האורך שווה בשווה', 'เพื่อแบ่งเท่ากัน', 'لتقسيم متساوٍ')
        : '';
    }
    // the foundation summary
    var fo = document.getElementById('bpFound');
    if (fo && p.type !== 'slab') fo.innerHTML = BP.footingSummary(p);
    // utilisation in an open swap panel
    if (BP._v3d && BP._swapRole) BP.swapPanel(BP._swapRole);
  }

  BP.footingSummary = function footingSummary(p) {
    var d = p.dims, ft = BP.footing(d), con = BP.concrete(p);
    return '<div class="bp-tot"><span>' +
        BP.tt('שטח משפיע לעמוד', 'พื้นที่รับต่อเสา', 'المساحة لكل عمود') + '</span><strong>' +
        BP.n1(ft.trib) + ' \u05de"\u05e8 \u00b7 ' + BP.n1(ft.axial) + ' kN</strong></div>' +
      '<div class="bp-tot"><span>' + BP.tt('צלע נדרשת', 'ด้านที่ต้องการ', 'الضلع المطلوب') +
        '</span><strong style="color:' + (ft.ok ? 'var(--primary,#2d6a4f)' : '#e65100') + ';">' +
        BP.n2(ft.reqSide) + ' \u05de\' ' + (ft.ok ? '\u2713' : '\u2014 ' +
        BP.tt('הגדל ל-', 'เพิ่มเป็น', 'زد إلى') + ' ' + ft.suggest) + '</strong></div>' +
      '<div class="bp-tot" style="border:none;"><span>' + BP.tt('בטון', 'คอนกรีต', 'خرسانة') +
        '</span><strong>' + BP.n2(con.slab) + ' + ' + BP.n2(con.footings) + ' = ' +
        BP.n2(con.total) + ' \u05de"\u05e7</strong></div>';
  };

  // The numbers that answer "did the rafter actually get longer when I
  // widened the span". Written straight into the DOM on every drag frame.
  BP.refreshReadouts = function refreshReadouts(p) {
    var host = document.getElementById('bpRead');
    if (!host) return;
    var d = p.dims;
    if (p.type === 'slab') {
      var a = BP.slabArea(p);
      host.innerHTML =
        row(BP.tt('שטח', 'พื้นที่', 'المساحة'), BP.n1(a) + ' \u05de"\u05e8') +
        (d.surface === 'asphalt' ? row(BP.tt('אספלט', 'แอสฟัลต์', 'أسفلت'), BP.n1(a) + ' \u05de"\u05e8 \u00b7 ' + d.slabTh + ' \u05de\'') : '') +
        (d.surface === 'asphalt' || d.surface === 'base'
          ? row(BP.tt('מצע מהודק', 'ชั้นรองบดอัด', 'طبقة مدكوكة'), BP.n2(a * d.baseTh) + ' \u05de"\u05e7')
          : row(BP.tt('בטון', 'คอนกรีต', 'خرسانة'), BP.n2(a*d.slabTh) + ' \u05de"\u05e7'));
      return;
    }
    var g = BP.geom(d), ft = BP.footing(d), con = BP.concrete(p);
    var rows = BP.takeoff(p), tot = BP.takeoffTotals(rows);
    host.innerHTML =
      row(BP.tt('אורך קורת גג', 'ความยาวคาน', 'طول الرافدة'), BP.n2(g.rafterLen) + ' m') +
      row(BP.tt('גובה רכס', 'สูงสัน', 'ارتفاع القمة'), BP.n2(g.ridgeH) + ' m') +
      row(BP.tt('מסגרות', 'เฟรม', 'إطارات'), g.frames + ' @ ' + BP.n2(g.actualBay) + ' m') +
      row(BP.tt('עמוד יחיד', 'เสาเดี่ยว', 'عمود واحد'), BP.n2(d.eaves) + ' m \u00d7 ' + g.cols) +
      row(BP.tt('שורות מרישים', 'แถวแป', 'صفوف المرايش'), (g.purlinRuns*2) + ' \u00d7 ' + BP.n1(d.length) + ' m') +
      row(BP.tt('שטח גג', 'พื้นที่หลังคา', 'مساحة السقف'), BP.n1(g.roofArea) + ' \u05de"\u05e8') +
      row(BP.tt('משקל פלדה', 'น้ำหนักเหล็ก', 'وزن الحديد'), BP.n2(tot.kg/1000) + ' ' + BP.tt('טון','ตัน','طن')) +
      row(BP.tt('בטון כולל', 'คอนกรีตรวม', 'إجمالي الخرسانة'), BP.n2(con.total) + ' \u05de"\u05e7') +
      row(BP.tt('צלע בסיס נדרשת', 'ด้านฐาน', 'ضلع القاعدة'),
        BP.n2(ft.reqSide) + ' m ' + (ft.ok ? '\u2713' : '\u26a0\ufe0f')) +
      row(BP.tt('עלות חומרים', 'ต้นทุน', 'التكلفة'), BP.money(tot.cost));
  };
  function row(k, v) {
    return '<div class="bp-read"><span>' + k + '</span><b>' + v + '</b></div>';
  }


  function _dim(id, k, v) {
    var p = BP.projById(id);
    if (!p) return;
    p.dims[k] = BOOL[k] ? !!v : TEXT[k] ? String(v) : (Number(v) || 0);
    // A section swap changes sizes, not which controls exist: patch the
    // model and readouts in place instead of repainting the sheet (the
    // repaint is what made the page jump on every profile change).
    var SECKEY = { colProfile: 1, rafterProfile: 1, purlinProfile: 1, girtProfile: 1, haunchProfile: 1,
                   trussBotProfile: 1, trussWebProfile: 1, girderProfile: 1 };
    if (SECKEY[k] && BP.refreshSections) { BP.saveP(); BP.refreshSections(p); return; }
    var TOPO = { skylights: 1, leanTo: 1, mezz: 1, colLines: 1, colEvery: 1 };
    if (BOOL[k] || TEXT[k] || TOPO[k]) { BP.saveP(); BP.open(id); return; }
    if (BP._v3d) BP._v3d.update(BP.model3d(p));
    // Numbers still have to reach the readouts, but only once the user
    // pauses — otherwise every keystroke rewrites the DOM under the cursor.
    if (_num) clearTimeout(_num);
    _num = setTimeout(function () { BP.saveP(); BP.open(id); }, 550);
  }
  function saveNow() {
    BP.saveP();
    BP.toast('\u2705 ' + BP.tt('נשמר', 'บันทึกแล้ว', 'تم الحفظ'));
  }

  // ── catalogue ──
  BP.openCatalog = function openCatalog() {
    BP._view = 'catalog';
    // The catalogue belongs to the owner: everyone else sees it read-only.
    var adm = BP.isAdmin();
    var dis = adm ? '' : ' disabled';
    var groups = {};
    (BP.C.profiles || []).forEach(function (p) { (groups[p.group] = groups[p.group] || []).push(p); });
    var body = '';
    Object.keys(groups).forEach(function (g) {
      var rows = '';
      groups[g].forEach(function (x) {
        rows += '<div style="display:grid;grid-template-columns:1.6fr .7fr .6fr .8fr 32px;gap:5px;margin-bottom:5px;">' +
          '<input class="bp-in"' + dis + ' value="' + BP.esc(x.name) + '" ' +
            'oninput="BuildPlan._prof(' + x.id + ',\'name\',this.value)">' +
          '<input class="bp-in"' + dis + ' type="number" step="any" value="' + (x.kgPerM || '') + '" ' +
            'placeholder="kg/m" oninput="BuildPlan._prof(' + x.id + ',\'kgPerM\',this.value)">' +
          '<input class="bp-in"' + dis + ' value="' + BP.esc(x.unit) + '" ' +
            'oninput="BuildPlan._prof(' + x.id + ',\'unit\',this.value)">' +
          '<input class="bp-in"' + dis + ' type="number" step="any" value="' + (x.price || '') + '" ' +
            'placeholder="\u20aa" oninput="BuildPlan._prof(' + x.id + ',\'price\',this.value)">' +
          (adm ? '<button class="bp-btn warn" style="padding:5px 7px;" ' +
            'onclick="BuildPlan._delProf(' + x.id + ')">\u2715</button>' : '<span></span>') + '</div>';
      });
      body += '<div class="bp-card"><div class="bp-lbl" style="margin-bottom:6px;">' + BP.esc(BP.dsp(g)) +
        '</div>' + rows +
        (adm ? '<button class="bp-btn ghost" style="padding:6px 10px;font-size:.78rem;" ' +
          'onclick="BuildPlan._addProf(\'' + BP.esc(g) + '\')">\u2795</button>' : '') + '</div>';
    });
    if (!adm) {
      body = '<div class="own-lock">\ud83d\udd12 ' +
        BP.tt('הקטלוג מנוהל על ידי מנהל המערכת — לצפייה בלבד', 'แคตตาล็อกจัดการโดยผู้ดูแลระบบ — ดูอย่างเดียว',
              'الكتالوج يديره المسؤول — للعرض فقط') + '</div>' + body;
    }
    var bar = (adm ? '<button class="bp-btn" onclick="BuildPlan._saveCat()">\ud83d\udcbe ' +
        BP.tt('שמור', 'บันทึก', 'حفظ') + '</button>' : '') +
      '<button class="bp-btn ghost" onclick="BuildPlan.render()">\u21a9 ' +
        BP.tt('חזרה', 'กลับ', 'رجوع') + '</button>';
    BP.paint(BP.shell('\ud83d\udcd0 ' + BP.tt('קטלוג פרופילים', 'แคตตาล็อกโปรไฟล์', 'كتالوج المقاطع'),
      bar, (adm ? priceHeader() : '') + body));
  };
  // Mutate only. Repainting here would replace the input being typed into;
  // the explicit שמור button writes, and the listener guard below stops our
  // own write bouncing back as a repaint.
  function catDenied() {
    BP.toast('\u26d4 ' + BP.tt('רק מנהל המערכת יכול לערוך את הקטלוג', 'เฉพาะผู้ดูแลระบบแก้ไขแคตตาล็อกได้', 'المسؤول فقط يمكنه تعديل الكتالوج'));
    return false;
  }
  function _prof(pid, k, v) {
    if (!BP.isAdmin()) return catDenied();
    (BP.C.profiles || []).forEach(function (x) {
      if (x.id === pid) x[k] = (k === 'kgPerM' || k === 'price') ? (Number(v) || 0) : v;
    });
  }
  function _addProf(g) {
    if (!BP.isAdmin()) return catDenied();
    BP.C.profiles.push({ id: BP.uid() + Math.random(), group: g, name: '', kgPerM: 0, unit: "מ'", price: 0 });
    BP.openCatalog();
  }
  function _delProf(pid) {
    if (!BP.isAdmin()) return catDenied();
    BP.C.profiles = (BP.C.profiles || []).filter(function (x) { return x.id !== pid; });
    BP.saveC();
    BP.openCatalog();
  }
  // Steel is sold by weight, not by the metre. Every merchant quotes a
  // shekels-per-kilo figure and the section price follows from kg/m, so
  // keeping the catalogue current is one number rather than seventeen.
  // There is no public price feed for Israeli steel — the pages that look
  // like one are generated content quoting different figures for the same
  // section on sibling pages — so this stays a number you set from a real
  // quote, with the sources listed next to it.
  function applySteelPrice() {
    if (!BP.isAdmin()) return catDenied();
    var v = Number((document.getElementById('bpKgPrice') || {}).value);
    if (!(v > 0)) { BP.toast('\u26a0\ufe0f ' + BP.tt('הזן מחיר לק"ג', 'ใส่ราคา/กก.', 'أدخل السعر/كغ')); return; }
    var n = 0;
    (BP.C.profiles || []).forEach(function (pr) {
      if (pr.kgPerM > 0 && pr.unit === "מ'") { pr.price = Math.round(pr.kgPerM * v * 100) / 100; n++; }
    });
    BP.C.steelPerKg = v;
    BP.C.pricedAt = Date.now();
    BP.saveC();
    BP.toast('\u2705 ' + n + ' ' + BP.tt('פרופילים תומחרו', 'โปรไฟล์ตั้งราคาแล้ว', 'مقاطع تم تسعيرها'));
    BP.openCatalog();
  }

  function priceHeader() {
    var when = BP.C.pricedAt ? new Date(BP.C.pricedAt).toLocaleDateString('he-IL') : '\u2014';
    return '<div class="bp-card">' +
      '<div class="bp-lbl" style="margin-bottom:6px;">\u2696\ufe0f ' +
        BP.tt('תמחור פלדה לפי משקל', 'ราคาเหล็กตามน้ำหนัก', 'تسعير الحديد بالوزن') + '</div>' +
      '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">' +
        '<input class="bp-in" id="bpKgPrice" type="number" step="0.1" style="width:110px;" ' +
          'value="' + (BP.C.steelPerKg || '') + '" placeholder="\u20aa/kg">' +
        '<button class="bp-btn" onclick="BuildPlan.applySteelPrice()">' +
          BP.tt('עדכן את כל הפרופילים', 'อัปเดตทั้งหมด', 'تحديث الكل') + '</button>' +
        '<span style="font-size:.74rem;color:var(--text-muted,#888);">' +
          BP.tt('עודכן', 'อัปเดต', 'حُدّث') + ': ' + when + '</span>' +
      '</div>' +
      '<div style="font-size:.72rem;color:var(--text-muted,#888);margin-top:8px;line-height:1.6;">' +
        BP.tt('אין הזנת מחירים אוטומטית לפלדה בישראל — האתרים שנראים כמו מחירון הם תוכן שיווקי שמצטט מחירים סותרים. עדכנו מהצעת מחיר אמיתית. מקורות שימושיים:',
           'ไม่มีฟีดราคาอัตโนมัติ อัปเดตจากใบเสนอราคาจริง',
           'لا توجد تغذية أسعار تلقائية — حدّث من عرض سعر حقيقي') + '<br>' +
        '<a href="https://www.saf.co.il/sal/list.php?t=24" target="_blank" rel="noopener" ' +
          'style="color:var(--accent,#ff9f43);">saf.co.il</a> \u00b7 ' +
        '<a href="https://panel-hashomron.co.il/%D7%9E%D7%95%D7%A6%D7%A8%D7%99%D7%9D/" target="_blank" ' +
          'rel="noopener" style="color:var(--accent,#ff9f43);">panel-hashomron.co.il</a> \u00b7 ' +
        '<a href="https://marzevit.co.il/product-category/%D7%9E%D7%95%D7%A6%D7%A8%D7%99-%D7%91%D7%A0%D7%99%D7%94-%D7%A7%D7%9C%D7%94/k-panelim/" ' +
          'target="_blank" rel="noopener" style="color:var(--accent,#ff9f43);">marzevit.co.il</a> \u00b7 ' +
        '<a href="https://www.biad.co.il/ipn" target="_blank" rel="noopener" ' +
          'style="color:var(--accent,#ff9f43);">biad.co.il</a>' +
      '</div></div>';
  }

  function _saveCat() {
    if (!BP.isAdmin()) return catDenied();
    BP.saveC();
    BP.toast('\u2705 ' + BP.tt('נשמר', 'บันทึกแล้ว', 'تم الحفظ'));
    BP.openCatalog();
  }

  // ── outputs ──
  // Read-only feeds for maintenance, so the pull direction does not require
  // maintenance to know anything about how a build project is stored.
  function listForImport() {
    return BP.loadAll().then(function () {
      return (BP.P.projects || []).map(function (p) {
        var rows = BP.takeoff(p), tot = BP.takeoffTotals(rows);
        return { id: p.id, name: p.name || BP.typeLabel(p.type),
                 lines: rows.length, cost: tot.cost };
      });
    });
  }

  function exportForQuote(id) {
    return BP.loadAll().then(function () {
      var p = BP.projById(id);
      if (!p) return null;
      return { id: p.id, name: p.name || BP.typeLabel(p.type), client: p.client || '',
               lines: takeoffLines(p), illustration: illustrationFor(p) };
    });
  }

  // ── Quote scope ──
  // The paragraph a client reads first: what is being built, on what, and
  // with which members - written from the plan itself so it never drifts
  // from the drawing. Plus two 3D stills (isometric, and a view along the
  // building with the roof frames highlighted) for the quote.
  function scopeText(p) {
    var d = p.dims || {}, T = BP.tt, M = function (n) { return n ? BP.dsp(n) : ''; };
    if (p.type !== 'shed' || p.hasStruct === false) {
      return (p.name || BP.typeLabel(p.type)) + (p.client ? ' · ' + p.client : '');
    }
    var g = BP.geom(d), L = BP.n1(d.length), W = BP.n1(d.span), m = T('מ׳', 'ม.', 'م');
    var area = Math.round((Number(d.length) || 0) * (Number(d.span) || 0));
    var hLo = BP.n1(d.eaves), hHi = BP.n1(g.ridgeH);
    var roof = g.mono ? T('גג חד־שיפועי', 'หลังคาลาดเดียว', 'سقف بميل واحد') : T('גג דו־שיפועי', 'หลังคาจั่ว', 'سقف جملوني');
    var lines = [];
    lines.push(T('הקמת קונסטרוקציית פלדה לקירוי סככה', 'งานโครงเหล็กหลังคาโรงเรือน', 'إنشاء هيكل فولاذي لسقف مظلة') +
      ' ' + L + ' × ' + W + ' ' + m + ' (' + area + ' ' + T('מ"ר', 'ตร.ม.', 'م²') + '), ' + roof +
      ' ' + T('בשיפוע', 'ลาด', 'بميل') + ' ' + BP.n1(d.pitch) + '°, ' + T('גובה', 'สูง', 'ارتفاع') + ' ' +
      (hLo !== hHi ? hLo + '–' + hHi : hLo) + ' ' + m + (d.wallMode === 'open' ? ', ' + T('מבנה פתוח', 'โครงสร้างเปิด', 'مبنى مفتوح') : '') + '.');
    lines.push(d.colExisting
      ? T('המבנה נשען על', 'ตั้งบน', 'يرتكز الهيكل على') + ' ' + g.cols + ' ' + T('עמודים קיימים', 'เสาเดิม', 'أعمدة قائمة') + ' (' + M(d.colProfile) + '), ' +
        T('בשתי שורות במרחק', 'สองแถว ห่าง', 'في صفين بمسافة') + ' ' + W + ' ' + m + ' - ' +
        T('העמודים והיסודות אינם כלולים בהצעה.', 'ไม่รวมเสาและฐานราก', 'الأعمدة والأساسات غير مشمولة.')
      : g.cols + ' ' + T('עמודים חדשים', 'เสาใหม่', 'أعمدة جديدة') + ' ' + M(d.colProfile) + (d.footings ? ' ' + T('על יסודות בטון', 'บนฐานคอนกรีต', 'على أساسات خرسانية') : '') + '.');
    var frames = g.frames * (g.slopes || 1);
    if (d.rafterType === 'truss') {
      lines.push(T('מערכת הגג', 'ระบบหลังคา', 'نظام السقف') + ': ' + frames + ' ' +
        T('מסבכים (אגדים) כל', 'โครงถัก ทุก', 'جملونات كل') + ' ' + BP.n1(g.actualBay) + ' ' + m + ', ' + T('עומק', 'ลึก', 'عمق') + ' ' + BP.n1(d.trussDepth) + ' ' + m +
        ' - ' + T('חגורה עליונה', 'คอร์ดบน', 'وتر علوي') + ' ' + M(d.rafterProfile) +
        ', ' + T('תחתונה', 'คอร์ดล่าง', 'سفلي') + ' ' + M(d.trussBotProfile || d.rafterProfile) +
        ', ' + T('ניצבים ואלכסונים', 'ตั้งและทแยง', 'قوائم وأقطار') + ' ' + M(d.trussWebProfile || d.trussBotProfile || d.rafterProfile) + '.');
    } else {
      lines.push(T('מערכת הגג', 'ระบบหลังคา', 'نظام السقف') + ': ' + frames + ' ' + T('קורות גג', 'คาน', 'روافد') + ' ' + M(d.rafterProfile) +
        ' ' + T('כל', 'ทุก', 'كل') + ' ' + BP.n1(g.actualBay) + ' ' + m + '.');
    }
    var extra = [];
    if (BP.girderDepth(d) > 0) extra.push(T('קורות אורך מסבכיות לאורך שורות העמודים', 'คานโครงถักตามแนวเสา', 'عوارض شبكية على طول صفوف الأعمدة') + ' (' + M(d.girderProfile || d.rafterProfile) + ', ' + T('עומק', 'ลึก', 'عمق') + ' ' + BP.n1(BP.girderDepth(d)) + ' ' + m + ')');
    if (d.haunch) extra.push(T('חיזוקי פינה', 'ค้ำมุม', 'دعامات ركن') + ' ' + M(d.haunchProfile || d.rafterProfile));
    extra.push((g.purlinRuns * (g.slopes || 1)) + ' ' + T('שורות מרישים', 'แถวแป', 'صفوف مدادات') + ' ' + M(d.purlinProfile) + ' ' + T('במרווח', 'ระยะ', 'بمسافة') + ' ' + (Math.round((Number(d.purlinSp) || 0) * 100) / 100) + ' ' + m);
    if (d.bracing) extra.push(d.braceType === 'cable' ? T('חיזוק רוח בכבלים', 'ค้ำลมด้วยสลิง', 'تدعيم رياح بكوابل') : T('חיזוקי רוח', 'ค้ำลม', 'تدعيمات رياح'));
    if (d.gutter) extra.push(T('מרזב', 'รางน้ำ', 'مزراب'));
    lines.push(extra.join('; ') + '.');
    if (d.roofClad && d.roofClad !== 'none') lines.push(T('כיסוי גג', 'วัสดุมุงหลังคา', 'تغطية السقف') + ': ' + BP.dsp(d.roofClad) + '.');
    var kg = BP.takeoffTotals(BP.takeoff(p)).kg;
    if (kg > 0) lines.push(T('משקל פלדה משוער', 'น้ำหนักเหล็กโดยประมาณ', 'وزن الفولاذ التقريبي') + ': ' + (kg >= 1000 ? BP.n1(kg / 1000) + ' ' + T('טון', 'ตัน', 'طن') : Math.round(kg) + ' kg') + '.');
    return lines.join('\n');
  }
  function quoteScope(id, o) {
    o = o || {};
    return BP.loadAll().then(function () {
      var p = BP.projById(id);
      if (!p) return null;
      var r = { text: scopeText(p), iso: '', svg: illustrationFor(p) };
      if (!(o.images && BP.snap3d)) return r;
      // PNG stills of a full-width canvas run to a megabyte each; a JPEG of
      // the same drawing is a tenth of that and prints the same.
      function jpg(url) {
        return new Promise(function (res) {
          if (!url) { res(''); return; }
          var im = new Image();
          im.onload = function () {
            try {
              var c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
              var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0);
              res(c.toDataURL('image/jpeg', 0.86));
            } catch (e) { res(url); }
          };
          im.onerror = function () { res(url); };
          im.src = url;
        });
      }
      // One 3D still, framed on the structure at the 2:1 of its box on the
      // quote. The maps are cropped to their boxes there, centred on the site.
      // From the front corner, a little lower than the editor's default: the
      // building spreads across a 2:1 box instead of standing in its middle.
      var iso = BP.snap3d(p, { w: 1600, h: 800, fit: true, cam: { yaw: -0.5, pitch: 0.32, zoom: 1, px: 0, py: 0 } });
      var site = BP.siteImage ? BP.siteImage(p, { z: 18, scale: 2, w: 800, h: 640 }) : Promise.resolve('');
      var area = BP.siteImage ? BP.siteImage(p, { z: 15, scale: 1, w: 800, h: 800, pin: true }) : Promise.resolve('');
      return Promise.all([jpg(iso), site, area]).then(function (a) {
        r.iso = a[0]; r.site = a[1]; r.area = a[2]; return r;
      });
    });
  }

  function toOrder(id) {
    var p = BP.projById(id);
    if (!p) return;
    if (typeof Orders === 'undefined') {
      BP.toast('\u26a0\ufe0f ' + BP.tt('מודול ההזמנות לא נטען', 'โมดูลไม่พร้อม', 'الوحدة غير محمّلة'));
      return;
    }
    BP.saveP();
    Orders.draftFrom({
      title: (p.name || BP.typeLabel(p.type)),
      source: 'buildplan',
      ref: BP.tt('פרויקט', 'โครงการ', 'مشروع') + ' #' + p.id,
      lines: BP.takeoff(p).map(function (r) {
        return { name: r.name, qty: BP.n1(r.qty), unit: r.unit, note: r.note };
      })
    });
  }

  // ── work stages ──────────────────────────────────────────────────────
  // The sheet that goes to whoever is actually building it. Ordered by
  // dependency, not by trade — the mistakes that cost money on these jobs
  // are sequencing mistakes: pouring before the sleeves are in, tiling
  // before the waterproofing, hanging a leaf before the posts have cured.
  function workStages(p) {
    var st = [];
    var d = p.dims;

    // Parenthesised: `A && B || C` would have let the second branch run
    // with the slab switched off.
    if (p.hasSlab !== false &&
        (p.type === 'slab' || (p.footprintArea > 0 && p.type !== 'shed'))) {
      st.push([BP.tt('עבודות עפר ומצע', 'งานดินและฐาน', 'أعمال الحفر والأساس'),
        BP.tt('חישוף, פילוס, מצע מהודק בשכבות 20 ס"מ. בדיקת ניקוז — משטח שאוסף מים ייסדק.',
           'ปรับพื้นและบดอัด', 'تسوية ودك')]);
      if (d.surface === 'asphalt') {
        st.push([BP.tt('מצע ואספלט', 'ชั้นรองและแอสฟัลต์', 'الطبقة والأسفلت'),
          BP.tt('מצע מהודק ' + BP.n2(d.baseTh) + ' מ\' בשכבות, ריסוס ביטומן, אספלט ' + BP.n2(d.slabTh) + ' מ\' מהודק במכבש. שיפוע ניקוז 1-2%.',
            'ชั้นรอง แล้วแอสฟัลต์', 'طبقة ثم أسفلت')]);
      } else if (d.surface === 'base') {
        st.push([BP.tt('מצע מהודק', 'ชั้นรองบดอัด', 'طبقة مدكوكة'),
          BP.tt('מצע ' + BP.n2(d.baseTh) + ' מ\' בשכבות של עד 20 ס"מ, הרטבה והידוק במכבש. שיפוע ניקוז 1-2%.',
            'บดอัดเป็นชั้น', 'دك على طبقات')]);
      } else {
        st.push([BP.tt('יציקת משטח', 'เทพื้น', 'صب السطح'),
          BP.tt('רשת מרותכת על ספסרים, עובי ' + BP.n1(d.slabTh) + ' מ\'. תפרי התפשטות כל 5-6 מ\'. ' +
             'אשפרה 7 ימים לפחות.', 'เทพื้นและบ่ม', 'الصب والمعالجة')]);
      }
    }

    // Gate on the COMPONENT, not on p.type. p.type only says what shape a
    // structure would be if there were one — it stays 'shed' on a project
    // that contains nothing but a gate, which is why a gate document was
    // printing "erect 5 frames" and "install the panel roof".
    if (p.hasStruct !== false && (p.type === 'shed' || p.type === 'house')) {
      var g = BP.geom(d), ft = BP.footing(d);
      // The pit is dug wider than the pad for working room; the plan tab's
      // pad element carries the engineer's blinding/dowel choices when
      // there is one, so the sequence says what THIS drawing says.
      var pad = (p.plan && p.plan.elements || []).filter(function (e) { return e.kind === 'pad'; })[0];
      var blind = pad ? pad.blind !== false : true;
      var rb = d.rebar || {};
      var lineNames = (d.colLines === 3) ? 'A, B, C' : 'A, B';
      var truss = d.rafterType === 'truss', gD = BP.girderDepth(d), frm = g.frames * (g.slopes || 1);
      var memName = truss ? BP.tt('אגדים', 'โครงถัก', 'جملونات') : BP.tt('קורות', 'คาน', 'روافد');
      if (d.colExisting) {
        // Roofing an existing frame: nothing is dug or poured. The work starts
        // by measuring what stands, because the steel is cut to it.
        st.push([BP.tt('מדידת העמודים הקיימים', 'วัดเสาเดิม', 'قياس الأعمدة القائمة'),
          BP.tt('סימון צירים על ' + g.cols + ' העמודים הקיימים (' + BP.dsp(d.colProfile) + ') ומדידה: מרחקים ואלכסונים, אנכיות, ורום ראש כל עמוד מול רום התכנון. ' +
             'בדיקת מצב העמודים והיסודות (חלודה, סדקים, עיגון). כל סטייה נכנסת למידות הייצור - לפני חיתוך.',
             'วัดเสาเดิม ' + g.cols + ' ต้น ก่อนตัดเหล็ก', 'قياس ' + g.cols + ' أعمدة قائمة قبل القص')]);
      } else {
      st.push([BP.tt('סימון גריד', 'ทำเครื่องหมายกริด', 'تخطيط الشبكة'),
        BP.tt('סימון ' + (d.colLines === 3 ? 3 : 2) + ' קווי עמודים (' + lineNames + ') ברוחב ' + BP.n1(d.span) + ' מ\' ו-' +
           g.frames + ' צירים לאורך במרווח ' + BP.n1(g.actualBay) + ' מ\' — ' + g.cols + ' נקודות. ' +
           'למדוד אלכסונים: שני האלכסונים של המלבן חייבים להיות שווים לפני שחופרים.',
           'ทำเครื่องหมายเสา ' + g.cols + ' จุด ตรวจเส้นทแยง', 'تحديد ' + g.cols + ' نقطة والتحقق من الأقطار')]);
      if (d.footings) {
        st.push([BP.tt('חפירת בורות', 'ขุดหลุม', 'حفر الحفر'),
          BP.tt(g.cols + ' בורות. היסוד ' + BP.n1(d.footW) + '\u00d7' + BP.n1(d.footW) + '\u00d7' + BP.n1(d.footD) +
             ' מ\', הבור כ-' + BP.n1(d.footW + 0.6) + '\u00d7' + BP.n1(d.footW + 0.6) + ' ועומק ' +
             BP.n1(d.footD + (pad ? pad.below : 0) + (blind ? 0.05 : 0)) + ' מ\' (כולל ' +
             (pad && pad.below ? 'ראש יסוד ' + BP.n1(pad.below) + ' מ\' מתחת לקרקע' : 'ראש בגובה הקרקע') +
             (blind ? ' ו-5 ס"מ בטון רזה' : '') + '). תחתית ישרה, בלי אדמה תחוחה.',
             'ขุด ' + g.cols + ' หลุม', 'حفر ' + g.cols + ' حفرة')]);
        st.push([BP.tt('בטון רזה, כלובים ופלטות', 'คอนกรีตหยาบ กรง แผ่น', 'خرسانة نظافة، أقفاص، صفائح'),
          BP.tt((blind ? 'יציקת 5 ס"מ בטון רזה בכל בור ויום ייבוש. ' : '') +
             'הנחת ' + g.cols + ' כלובים (' + (rb.mainN || 4) + '\u00d8' + (rb.mainD || 12) + ', חישוקים \u00d8' + (rb.stirD || 8) + '@' + BP.n1(rb.stirSp || 20) +
             ') על שומרי מרחק ' + BP.n1(rb.cover || 5) + ' ס"מ. פלטת בסיס עם ' + 4 + ' ברגי עיגון בתבנית, מפולסת ובמרחקים לפי שרטוט העמוד — לא אחרי היציקה.',
             'วางกรงและแผ่นฐาน ปรับระดับ', 'وضع الأقفاص والصفائح وتسويتها')]);
        st.push([BP.tt('יציקת יסודות', 'เทฐานราก', 'صب الأساسات'),
          BP.tt('בטון ב-30, ' + BP.n2(ft.volAll) + ' מ"ק (+10% הזמנה). ויברציה, בדיקת פילוס הפלטות מיד אחרי היציקה. אשפרה 7 ימים לפני העמסת שלד.',
             'เทและบ่ม 7 วัน', 'الصب والمعالجة 7 أيام')]);
      } else {
        st.push([BP.tt('עוגנים ויציקה', 'สมอและเท', 'المراسي والصب'),
          BP.tt('בורגי עיגון בתבנית לפי פלטת הבסיס, לא לאחר היציקה. אשפרה 7 ימים לפני העמסת שלד.',
             'สมอก่อนเท', 'المراسي قبل الصب')]);
      }
      }
      if (truss || gD > 0) {
        st.push([BP.tt('ייצור', 'ผลิต', 'التصنيع'),
          BP.tt((truss ? frm + ' אגדים ' + BP.n1(g.rafterLen) + ' מ\' בעומק ' + BP.n1(d.trussDepth) + ' מ\' (חגורה עליונה ' + BP.dsp(d.rafterProfile) +
                ', תחתונה ' + BP.dsp(d.trussBotProfile || d.rafterProfile) + ', ניצבים ואלכסונים ' + BP.dsp(d.trussWebProfile || d.trussBotProfile || d.rafterProfile) + ')' : '') +
             (truss && gD > 0 ? ' ו-' : '') +
             (gD > 0 ? '2 קורות אורך מסבכיות ' + BP.n1(d.length) + ' מ\' בעומק ' + BP.n1(gD) + ' מ\' (' + BP.dsp(d.girderProfile || d.rafterProfile) + ')' : '') +
             '. ייצור על שולחן לפי פרט ' + (truss ? 'האגד' : 'קורת האורך') + ' ורשימת החיתוך; כל היחידות זהות - לבדוק את הראשונה מול המידות שנמדדו לפני ייצור השאר.',
             'ผลิตโครงถักตามแบบ', 'تصنيع الجملونات حسب التفصيل')]);
      }
      st.push(d.colExisting
        ? [BP.tt('הרמה והרכבה', 'ยกและประกอบ', 'الرفع والتركيب'),
           BP.tt((gD > 0 ? 'הרכבת קורות האורך על העמודים הקיימים, ' : '') + 'הרמת ' + frm + ' ה' + memName + ' ' +
              (d.roofType === 'mono' ? 'בשיפוע חד-כיווני ' + BP.n1(d.pitch) + '\u00b0' : 'לרכס') +
              (d.haunch ? ', חיזוקי פינה ' + BP.dsp(d.haunchProfile || d.rafterProfile) : '') + '. ' +
              'ריתוך/ברגים לעמודים הקיימים רק אחרי בדיקת פילוס. לא לשחרר את הקשירות הזמניות לפני הייצוב.',
              'ยกและประกอบบนเสาเดิม', 'الرفع والتركيب على الأعمدة القائمة')]
        : [BP.tt('הקמת עמודים ו' + memName, 'ตั้งเสาและโครงหลังคา', 'نصب الأعمدة والسقف'),
           BP.tt(g.cols + ' עמודים ' + BP.dsp(d.colProfile) + ' על הפלטות, פילוס ואיזון זמני. ' +
              (gD > 0 ? 'קורות אורך על העמודים, ' : '') + memName + ' ' + BP.dsp(d.rafterProfile) + ' ' +
              (d.roofType === 'mono' ? 'בשיפוע חד-כיווני ' + BP.n1(d.pitch) + '\u00b0' : 'לרכס') +
              (d.haunch ? ', חיזוקי פינה ' + BP.dsp(d.haunchProfile || d.rafterProfile) : '') + '. ' +
              'לא לשחרר את הקשירות הזמניות לפני הייצוב.',
              'ตั้งเสาและคาน', 'نصب الأعمدة والروافد')]);
      if (d.bracing) {
        // An open shed has no walls to brace - the X goes in the roof only.
        var where = d.wallMode === 'open' ? BP.tt('בגג, בשתי מפתחות הקצה', 'ที่หลังคา ช่วงปลาย', 'في السقف، فتحتا الطرفين')
                                          : BP.tt('בגג ובקירות של מפתחות הקצה', 'หลังคาและผนังช่วงปลาย', 'السقف وجدران الطرفين');
        st.push([BP.tt('ייצוב', 'ค้ำยัน', 'التثبيت'),
          BP.tt(d.braceType === 'cable'
            ? 'כבלי פלדה בצורת X ' + where + ', עם מותחן בכל כבל. למתוח בהדרגה ובאיזון - כבל אחד מתוח מדי מעקם את המסגרת.'
            : 'אלכסוני ייצוב ' + where + '. לחזק סופית רק אחרי יישור השלד.',
            'ติดค้ำยัน', 'تركيب التثبيت')]);
      }
      var girts = d.wallMode !== 'open' && d.wallClad !== 'none';
      st.push([girts ? BP.tt('מרישים ומסילות', 'แปและราง', 'المدادات') : BP.tt('מרישים', 'แป', 'المدادات'),
        BP.tt(g.purlinRuns * (g.slopes || 1) + ' שורות מרישים ' + BP.dsp(d.purlinProfile) + ' כל ' + (Math.round((Number(d.purlinSp) || 0) * 100) / 100) + ' מ\'' +
           (girts ? ', מסילות קיר ' + BP.dsp(d.girtProfile) : '') + '. יישור סופי של השלד לפני החיפוי.',
           'ติดแปและปรับ', 'تركيب المدادات والضبط')]);
      if (d.roofClad !== 'none') {
        st.push([BP.tt('חיפוי גג', 'มุงหลังคา', 'تغطية السقف'),
          BP.tt('התקנת ' + BP.dsp(d.roofClad) + ' מהצד המוגן מהרוח כלפי הרוח, חפיפה לפי היצרן. ' +
             (d.gutter ? 'מרזבים וניקוז לפני הקירות.' : ''),
             'มุงตามทิศลม', 'التغطية حسب اتجاه الريح')]);
      }
      if (d.wallMode !== 'open' && d.wallClad !== 'none') {
        st.push([BP.tt('חיפוי קירות', 'ติดผนัง', 'تغطية الجدران'),
          BP.tt('התקנת ' + BP.dsp(d.wallClad) + ', פתחים לחלונות ולשער לפי התוכנית.',
             'ติดตั้งผนัง', 'تركيب الجدران')]);
      }
    }

    if (typeof Gates !== 'undefined') {
      (p.gates || []).forEach(function (gt, i) {
        Gates.stages(gt).forEach(function (row) {
          st.push([(gt.name || (BP.tt('שער','ประตู','بوابة') + ' ' + (i+1))) + ' \u00b7 ' + row[0], row[1]]);
        });
      });
    }
    if (typeof LivingUnit !== 'undefined' && p.living && p.living.people) {
      LivingUnit.stages(p.living).forEach(function (row) {
        st.push([BP.tt('מגורים','ที่พัก','سكن') + ' \u00b7 ' + row[0], row[1]]);
      });
    }

    if (!st.length) return '';
    var rows = st.map(function (r, i) {
      return '<tr><td style="width:26px;text-align:center;font-weight:800;">' + (i+1) + '</td>' +
        '<td style="width:210px;font-weight:700;">' + BP.esc(r[0]) + '</td>' +
        '<td>' + BP.esc(r[1]) + '</td>' +
        '<td style="width:70px;"></td></tr>';
    }).join('');

    return '' +
      '<h2>\ud83d\udccb ' + BP.tt('שלבי עבודה והכנות', 'ขั้นตอนงาน', 'مراحل العمل') + '</h2>' +
      '<p style="font-size:.8rem;color:#555;">' +
        BP.tt('הסדר הוא סדר תלות, לא סדר מקצועות. רוב התקלות היקרות בעבודות האלה הן תקלות רצף.',
           'ลำดับตามการพึ่งพา', 'الترتيب حسب التبعية') + '</p>' +
      '<table><thead><tr><th>#</th><th>' + BP.tt('שלב', 'ขั้นตอน', 'المرحلة') + '</th><th>' +
        BP.tt('הכנות ודגשים', 'การเตรียมและข้อควรระวัง', 'التحضير والملاحظات') + '</th><th>' +
        BP.tt('בוצע', 'เสร็จ', 'تم') + '</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  // Print colours hardcoded — the sheet opens in a bare tab with no theme.
  // What this document is about, in the project's own terms. Printing
  // "סככה / מבנה קל · 10 × 20 m, 5 מסגרות" at the top of a gate document
  // is the header contradicting every page under it.
  function contentsLabel(p) {
    var parts = [];
    if (p.hasStruct !== false && p.type !== 'slab') parts.push(BP.typeLabel(p.type));
    if (p.type === 'slab' || (p.hasSlab !== false && p.hasStruct === false)) {
      parts.push(BP.tt('משטח בטון', 'พื้นคอนกรีต', 'سطح خرساني'));
    }
    if ((p.gates || []).length) {
      parts.push((p.gates.length > 1 ? p.gates.length + ' ' : '') +
        BP.tt('שערים', 'ประตู', 'بوابات'));
    }
    if (p.living && p.living.people) {
      parts.push(BP.tt('מתחם מגורים', 'ที่พัก', 'مجمع سكني') + ' ' + p.living.people);
    }
    return parts.length ? parts.join(' + ') : BP.typeLabel(p.type);
  }

  // opts.stages === false prints the quantities alone. The work-stages
  // sheet is for whoever is building it; a supplier pricing the steel does
  // not need to be told when to pour, and sending it invites questions
  // about scope that have nothing to do with the price.
  // The same verdict the design screen shows, on the sheet that goes to the
  // fabricator. A utilisation is only useful next to the drawing it applies
  // to, and the person welding the gate is the one who needs to see a red
  // number before the steel is cut.
  function gateCheckPrint(g) {
    if (typeof Gates === 'undefined' || !Gates.checks) return '';
    var rows = Gates.checks(g).filter(function (r) { return r.known; });
    if (!rows.length) return '';
    var body = rows.map(function (r) {
      return '<tr><td>' + BP.esc(Gates.roleLabel(r.role)) + '</td>' +
        '<td>' + BP.esc(r.name) + '</td>' +
        '<td>' + BP.esc(r.why) + '</td>' +
        '<td style="text-align:center;">' + BP.n1(r.M) + '</td>' +
        '<td style="text-align:center;font-weight:800;color:' +
          (r.ok ? '#1b7a4b' : '#b3261e') + ';">' +
          Math.round(r.util * 100) + '% ' + (r.ok ? '\u2713' : '\u2715') + '</td></tr>';
    }).join('');
    return '<table class="bp-tbl" style="margin-top:6px;"><thead><tr>' +
      '<th>' + BP.tt('רכיב', 'ชิ้นส่วน', 'العنصر') + '</th>' +
      '<th>' + BP.tt('חתך', 'หน้าตัด', 'المقطع') + '</th>' +
      '<th>' + BP.tt('פעולה קובעת', 'แรงกระทำ', 'الفعل الحاكم') + '</th>' +
      '<th>M (kNm)</th>' +
      '<th>' + BP.tt('ניצול', 'การใช้งาน', 'الاستغلال') + '</th>' +
      '</tr></thead><tbody>' + body + '</tbody></table>' +
      '<div style="font-size:.72rem;color:#666;margin-top:4px;">' +
        BP.tt('בדיקה ראשונית במאמצים מותרים — אינה מחליפה תכנון קונסטרוקטור.',
              'ตรวจสอบเบื้องต้น', 'فحص أولي لا يغني عن التصميم الإنشائي.') + '</div>';
  }

  function printProject(id, opts) {
    opts = opts || {};
    var p = BP.projById(id);
    if (!p) return;
    var rows = BP.takeoff(p), tot = BP.takeoffTotals(rows);
    var struct = !(p.type === 'slab' || p.hasStruct === false);
    var d = p.dims || {};
    var g = struct ? BP.geom(d) : null;
    var full = opts.stages !== false;          // "כתב כמויות בלבד" prints the quantities alone
    var body = '';
    rows.forEach(function (r, i) {
      var lp = BP.linePrice(r);
      body += '<tr><td>' + (i + 1) + '</td><td>' + BP.esc(BP.dsp(r.name)) + '</td><td>' + BP.n1(r.qty) +
        '</td><td>' + BP.esc(BP.dsp(r.unit)) + '</td><td>' + (r.kg ? BP.n1(r.kg) : '—') + '</td>' +
        '<td>' + (lp ? BP.money(lp) : '—') + '</td>' +
        '<td>' + (lp ? BP.money(r.qty * lp) : '—') + '</td>' +
        '<td>' + BP.esc(r.note) + '</td></tr>';
    });
    var title = BP.esc(p.name || BP.typeLabel(p.type));
    var nPage = 0;
    // Every major part gets a page of its own: the drawing at a size it can
    // be read and built from, and the numbers that belong to that part.
    function page(head, inner, cls) {
      nPage++;
      return '<section class="pg' + (cls ? ' ' + cls : '') + '"><div class="pg-h"><span>' + title + (p.client ? ' · ' + BP.esc(p.client) : '') + '</span>' +
        '<b>' + head + '</b></div>' + inner + '</section>';
    }
    function ink(svg) {
      return String(svg || '')
        .replace(/var\(--primary,#2d6a4f\)/g, '#2d6a4f')
        .replace(/var\(--accent,#ff9f43\)/g, '#e07b00')
        .replace(/var\(--water,#4fc3f7\)/g, '#1565c0')
        .replace(/var\(--text-muted,#[0-9a-f]+\)/g, '#777')
        .replace(/var\(--text,#[0-9a-f]+\)/g, '#222');
    }
    function kv(list) {
      return '<table class="kv">' + list.filter(Boolean).map(function (x) {
        return '<tr><td>' + x[0] + '</td><td>' + x[1] + '</td></tr>';
      }).join('') + '</table>';
    }
    function util(role, name) {
      if (!name || !BP.checkMember) return '';
      var c = BP.checkMember(role, name, d);
      if (!c || !c.known) return '';
      return ' · <b style="color:' + (c.ok ? '#1b7a4b' : '#b3261e') + ';">' + Math.round(c.util * 100) + '%</b> ' + BP.esc(c.why || '');
    }
    var M = function (x) { return '<span dir="ltr">' + BP.esc(x) + '</span>'; };

    // ── 1. general: what it is, the main section and plan, key data ──
    var meta = '<div class="meta">' + contentsLabel(p) +
      (g ? '<br>' + BP.n1(d.span) + ' × ' + BP.n1(d.length) + ' m, ' +
           BP.tt('גובה', 'สูง', 'ارتفاع') + ' ' + BP.n1(d.eaves) + ' m, ' +
           BP.tt('שיפוע', 'ชัน', 'ميل') + ' ' + BP.n1(d.pitch) + '°, ' +
           g.frames + ' ' + BP.tt('מסגרות', 'เฟรม', 'إطارات') + ' @ ' + BP.n1(g.actualBay) + ' m'
         : '<br>' + BP.n1(BP.slabArea(p)) + ' \u05de"\u05e8 \u00d7 ' + (d.surface === 'base' ? d.baseTh : d.slabTh) + ' \u05de\'' +
           (d.surface === 'asphalt' ? ' ' + BP.tt('אספלט', 'แอสฟัลต์', 'أسفلت') + ' + ' + d.baseTh + ' \u05de\' ' + BP.tt('מצע', 'ชั้นรอง', 'طبقة') :
            d.surface === 'base' ? ' ' + BP.tt('מצע מהודק', 'ชั้นรองบดอัด', 'طبقة مدكوكة') : '')) +
      (p.footprintArea > 0 ? '<br>' + BP.tt('שטח מסומן במפה', 'พื้นที่จากแผนที่', 'المساحة المرسومة') +
        ': ' + BP.n1(p.footprintArea) + ' \u05de"\u05e8' : '') +
      '</div>';
    var drawing = (p.hasStruct === false && p.type !== 'slab') ? '' : ink(BP.svg(p));
    var keyData = g ? kv([
      [BP.tt('עמודים', 'เสา', 'أعمدة'), g.cols + ' × ' + M(d.colProfile) + (d.colExisting ? ' · ' + BP.tt('קיימים (לא בכתב הכמויות)', 'มีอยู่แล้ว', 'قائمة') : '') + util('col', d.colProfile)],
      [d.rafterType === 'truss' ? BP.tt('אגדים', 'โครงถัก', 'جملونات') : BP.tt('קורות גג', 'คานหลังคา', 'روافد'),
        (g.frames * g.slopes) + ' × ' + M(d.rafterProfile) + util('rafter', d.rafterProfile)],
      d.rafterType === 'truss' ? [BP.tt('חגורה תחתונה / רשת', 'คอร์ดล่าง / ตั้ง', 'وتر سفلي / شبكة'), M(d.trussBotProfile || '') + util('trussBot', d.trussBotProfile) + ' · ' + M(d.trussWebProfile || '') + util('trussWeb', d.trussWebProfile)] : null,
      BP.girderDepth(d) > 0 ? [BP.tt('קורות אורך', 'คานตามยาว', 'عوارض طولية'), M(d.girderProfile || '') + ' · ' + BP.tt('עומק', 'ลึก', 'عمق') + ' ' + BP.n1(BP.girderDepth(d)) + ' m'] : null,
      [BP.tt('מרישים', 'แป', 'مدادات'), (g.purlinRuns * g.slopes) + ' × ' + M(d.purlinProfile) + util('purlin', d.purlinProfile)],
      [BP.tt('משקל פלדה', 'น้ำหนักเหล็ก', 'وزن الحديد'), BP.n1(tot.kg) + ' kg'],
      [BP.tt('עלות חומרים (קטלוג)', 'ต้นทุนวัสดุ', 'تكلفة المواد'), BP.money(tot.cost)]
    ]) : '';
    // The 3D still: an isometric of the whole structure, and a view along
    // the building with the roof frames (trusses / rafters) highlighted, so
    // it is plain what sits on what.
    var iso = (struct && BP.snap3d) ? BP.snap3d(p, { cam: { yaw: -0.68, pitch: 0.42, zoom: 1.05, px: 0, py: 0 } }) : '';
    var endV = (struct && BP.snap3d && full) ? BP.snap3d(p, { sel: 'rafter', dims: false,
                  cam: { yaw: -1.25, pitch: 0.16, zoom: 1.15, px: 0, py: 0 } }) : '';
    var img3d = iso ? '<div class="bp-draw" style="text-align:center;"><img src="' + iso + '" style="width:100%;max-height:118mm;object-fit:contain;"></div>' +
      '<div class="note">' + BP.tt('מבט איזומטרי של המבנה כולו.', 'มุมมองสามมิติ', 'منظور ثلاثي الأبعاد') + '</div>' : '';
    var pages = page(BP.tt('כללי', 'ทั่วไป', 'عام'),
      '<h1>' + title + '</h1>' + meta + img3d + drawing +
      (keyData ? '<h2>' + BP.tt('נתוני המבנה', 'ข้อมูลโครงสร้าง', 'بيانات المبنى') + '</h2>' + keyData : '') +
      '<div class="note">' + BP.tt('אחוזי ניצול: בדיקה ראשונית במאמצים מותרים — אינה מחליפה תכנון קונסטרוקטור.', 'ตรวจสอบเบื้องต้น', 'فحص أولي لا يغني عن التصميم الإنشائي.') + '</div>', 'pg-cover');

    if (full && endV) {
      // ── 1b. 3D: where the roof frames sit ──
      pages += page(BP.tt('מבט תלת־ממדי · מיקום האגדים', 'มุมมองสามมิติ · ตำแหน่งโครงถัก', 'منظور ثلاثي الأبعاد · مواقع الجملونات'),
        '<div class="bp-draw" style="text-align:center;"><img src="' + BP.snap3d(p, { sel: 'rafter', dims: false, cam: { yaw: -0.68, pitch: 0.42, zoom: 1.05, px: 0, py: 0 } }) + '" style="width:100%;max-height:120mm;object-fit:contain;"></div>' +
        '<div class="bp-draw" style="text-align:center;"><img src="' + endV + '" style="width:100%;max-height:120mm;object-fit:contain;"></div>' +
        '<div class="note">' + BP.tt((d.rafterType === 'truss' ? 'האגדים' : 'קורות הגג') + ' מודגשים, שאר המבנה בגוון בהיר (למעלה: מבט איזומטרי, למטה: מבט לאורך המבנה). כחול: אגדים וקורות אורך, חום: מרישים, ירוק: ייצוב, אפור: עמודים קיימים' +
          (BP.girderDepth(d) > 0 ? ' — יושבים על קורות האורך המסבכיות שבין העמודים' : ' — על ראשי העמודים') + '.',
          'โครงหลังคาเน้น ส่วนอื่นจาง', 'إطارات السقف مبرزة والباقي باهت') + '</div>', 'pg-big');
    }
    if (full && struct && BP.roofPlanSvg) {
      // ── 2. plan of the structure ──
      pages += page(BP.tt('תוכנית קונסטרוקציה', 'ผังโครงสร้าง', 'مخطط الهيكل'),
        '<div class="bp-draw">' + BP.roofPlanSvg(p) + '</div>' +
        '<div class="note">' + BP.tt('עמודים: עיגול (אפור = קיים). כחול: אגדים/מסגרות וקורות אורך. כתום: מרישים. ירוק: ייצוב גג.',
          'เสา, โครง, แป, ค้ำยัน', 'أعمدة، إطارات، مدادات، تثبيت') + '</div>', 'pg-big');
    }
    if (full && struct && d.rafterType === 'truss' && BP.trussSvg) {
      // ── 3. truss detail ──
      pages += page(BP.tt('פרט אגד', 'รายละเอียดโครงถัก', 'تفصيل الجملون') + ' · ' + (g.frames * g.slopes) + ' ' + BP.tt('יח\'', 'ชุด', 'وحدة'),
        '<div class="bp-draw">' + BP.trussSvg(p) + '</div>' +
        kv([
          [BP.tt('חגורה עליונה', 'คอร์ดบน', 'وتر علوي'), M(d.rafterProfile) + util('rafter', d.rafterProfile)],
          [BP.tt('חגורה תחתונה', 'คอร์ดล่าง', 'وتر سفلي'), M(d.trussBotProfile || d.rafterProfile) + util('trussBot', d.trussBotProfile)],
          [BP.tt('ניצבים ואלכסונים', 'ตั้งและทแยง', 'قوائم وأقطار'), M(d.trussWebProfile || d.trussBotProfile || '') + util('trussWeb', d.trussWebProfile)],
          [BP.tt('עומק / אורך', 'ลึก / ยาว', 'عمق / طول'), BP.n2 ? BP.n2(d.trussDepth) + ' / ' + BP.n2(g.rafterLen) + ' m' : d.trussDepth + ' / ' + g.rafterLen.toFixed(2) + ' m']
        ]) +
        '<h2>✂ ' + BP.tt('רשימת חיתוך · אגד', 'รายการตัด · โครงถัก', 'قائمة القص · جملون') + '</h2>' + BP.trussCutList(p, 'truss'));
    }
    if (full && struct && BP.girderDepth(d) > 0 && BP.girderSvg) {
      // ── 4. longitudinal girders ──
      pages += page(BP.tt('קורות אורך מסבכיות', 'คานตามยาว', 'العوارض الطولية'),
        '<div class="bp-draw">' + BP.girderSvg(p) + '</div>' +
        kv([
          [BP.tt('חגורות', 'คอร์ด', 'أوتار'), M(d.girderProfile || d.rafterProfile)],
          [BP.tt('ניצבים ואלכסונים', 'ตั้งและทแยง', 'قوائم وأقطار'), M(d.trussWebProfile || d.girderProfile || '')],
          [BP.tt('עמודים בצירים', 'เสาที่แกน', 'أعمدة على المحاور'), g.colFrameIdx.map(function (i) { return i + 1; }).join(', ')]
        ]) +
        '<h2>✂ ' + BP.tt('רשימת חיתוך · קורות אורך', 'รายการตัด · คานตามยาว', 'قائمة القص · عوارض') + '</h2>' + BP.trussCutList(p, 'girder'));
    }
    if (full && BP.rebarSvg && d.footings && struct && !d.colExisting) {
      // ── 5. foundations ──
      var rbs = BP.rebarSvg(p, { print: true }), ft = BP.footing(d);
      if (rbs) pages += page(BP.tt('יסודות', 'ฐานราก', 'الأساسات'),
        '<div class="bp-draw">' + rbs + '</div>' +
        kv([
          [BP.tt('יסודות', 'ฐานราก', 'أساسات'), ft.n + ' × ' + BP.n1(d.footW) + ' × ' + BP.n1(d.footW) + ' × ' + BP.n1(d.footD) + ' m'],
          [BP.tt('עומס לעמוד', 'แรงต่อเสา', 'حمل لكل عمود'), BP.n1(ft.axial) + ' kN · ' + BP.tt('נדרש', 'ต้องการ', 'مطلوب') + ' ' + BP.n2(ft.reqSide) + ' m ' + (ft.ok ? '✓' : '✕')],
          [BP.tt('בטון', 'คอนกรีต', 'خرسانة'), BP.n1(ft.volAll) + ' מ"ק']
        ]));
    }
    if (full && typeof Gates !== 'undefined') {
      // ── gates, one page each ──
      (p.gates || []).forEach(function (gt, i) {
        pages += page('🚧 ' + BP.esc(gt.name || (BP.tt('שער', 'ประตู', 'بوابة') + ' ' + (i + 1))) + ' · ' + BP.esc(Gates.typeLabel(gt.type)),
          '<div class="bp-draw">' + Gates.svg(gt, { print: true }) + '</div>' +
          ((gt.horns || (gt.rebar && gt.rebar.show)) ? '<div class="bp-draw">' + Gates.detailSvg(gt, { print: true }) + '</div>' : '') +
          gateCheckPrint(gt));
      });
    }
    if (full && typeof LivingUnit !== 'undefined' && p.living && p.living.people) {
      pages += page('🏠 ' + BP.tt('מתחם מגורים', 'ที่พัก', 'مجمع سكني') + ' · ' + p.living.people + ' ' + BP.tt('אנשים', 'คน', 'أشخاص'),
        '<div class="bp-draw">' + LivingUnit.svg(p.living, { print: true }) + '</div>');
    }
    // ── bill of quantities ──
    pages += page(BP.tt('כתב כמויות', 'รายการวัสดุ', 'جدول الكميات'),
      (full ? '' : '<h1>' + title + '</h1>' + meta) +
      '<table><thead><tr><th>#</th><th>' + BP.tt('פריט', 'รายการ', 'صنف') + '</th><th>' +
        BP.tt('כמות', 'จำนวน', 'كمية') + '</th><th>' + BP.tt('יחידה', 'หน่วย', 'وحدة') + '</th><th>' +
        BP.tt('משקל', 'น้ำหนัก', 'وزن') + '</th><th>' + BP.tt('מחיר', 'ราคา', 'سعر') + '</th><th>' +
        BP.tt('סה"כ', 'รวม', 'مجموع') + '</th><th>' + BP.tt('הערה', 'หมายเหตุ', 'ملاحظة') + '</th></tr></thead>' +
      '<tbody>' + body + '</tbody><tfoot><tr><td colspan="4">' +
        BP.tt('משקל פלדה', 'น้ำหนักเหล็ก', 'وزن الحديد') + '</td><td>' + BP.n1(tot.kg) + ' kg</td>' +
        '<td>' + BP.tt('סה"כ', 'รวม', 'مجموع') + '</td><td colspan="2">' + BP.money(tot.cost) +
        '</td></tr></tfoot></table>');
    if (full) {
      var st = workStages(p);
      if (st) pages += page(BP.tt('שלבי עבודה', 'ขั้นตอนงาน', 'مراحل العمل'), st);
    }

    var html = '<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="utf-8">' +
      '<title>' + title + '</title><style>' +
      '@page{size:A4 landscape;margin:10mm;}' +
      'body{font-family:Heebo,Arial,sans-serif;direction:rtl;color:#222;background:#fff;padding:0 14px;margin:0;}' +
      '.pg{page-break-after:always;break-after:page;padding-top:4px;}.pg:last-of-type{page-break-after:auto;break-after:auto;}' +
      '.pg-h{display:flex;justify-content:space-between;border-bottom:2px solid #1f3a5f;padding:4px 0;margin-bottom:8px;font-size:.82rem;color:#1f3a5f;}' +
      'h1{font-size:1.25rem;margin:0 0 4px;}h2{font-size:1rem;margin:12px 0 6px;}' +
      '.meta{font-size:.84rem;color:#555;line-height:1.7;}.note{font-size:.72rem;color:#666;margin-top:6px;}' +
      '.bp-draw{background:#f4f6f4;border:1px solid #ddd;border-radius:8px;padding:10px;margin:8px 0;}' +
      'table{width:100%;border-collapse:collapse;margin-top:8px;}' +
      'th,td{border:1px solid #bbb;padding:5px 7px;font-size:.78rem;text-align:right;}' +
      'th{background:#eef3ee;font-weight:800;}tfoot td{font-weight:800;background:#f7f9f7;}' +
      '.kv td:first-child{width:28%;color:#555;background:#fafafa;}' +
      // A drawing never spills onto a page of its own: capped to the sheet.
      '.bp-draw svg{max-height:105mm;}.pg-cover .bp-draw{padding:4px;margin:4px 0;}.pg-cover .bp-draw svg{max-height:46mm;}.pg-cover td{padding:3px 6px;}.pg-big .bp-draw svg{max-height:160mm;}' +
      '</style></head><body>' + pages +
      '<p style="margin-top:12px;font-size:.8rem;">\u05e9\u05d5\u05e8\u05e9\u05d9\u05dd \u05e4\u05dc\u05d5\u05e1 \u05d1\u05e2"\u05de / ROOTS PLUS LTD</p>' +
      '</body></html>';
    if (window.Util && typeof window.Util.exportReport === 'function') {
      window.Util.exportReport(html, (p.name || 'project').replace(/\s+/g, '_') +
        (opts.stages === false ? '_' + BP.tt('כתב_כמויות', 'รายการวัสดุ', 'الكميات') : '') + '.html');
    }
  }

  // Footprints should be visible on the map without opening the module.
  // Login happens well after load, so this waits for a manager session and
  // a live map instead of testing once and giving up.
  var _booted = false;
  function boot() {
    if (_booted) return true;
    if (!BP.isManager()) return false;
    if (!(window.MapAccess && MapAccess.getMap && MapAccess.getMap())) return false;
    if (!window.L) return false;
    _booted = true;
    BP.loadAll().then(function () { BP.listen(); BP.drawFootprints(); }).catch(function () {});
    return true;
  }

  function watchForSession() {
    if (boot()) return;
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      if (boot() || tries > 120) clearInterval(iv);   // give up after ~4 min
    }, 2000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(watchForSession, 1200); });
  } else {
    setTimeout(watchForSession, 1200);
  }

  // Re-assert the layer after a login or a tab switch repaints the map.
  window.addEventListener('focus', function () { if (_booted) BP.drawFootprints(); });

  
  // ── public API (was the IIFE return value) ──
  var API = {
    open: BP.openModule,
    openProject: BP.open,
    card: BP.card,
    pushToMaint: pushToMaint,
    newMaint: newMaint,
    openMaint: openMaint,
    backToMaint: function () { BP.close(); if (typeof Maintenance !== 'undefined') Maintenance.showProjectsList(); },
    close: BP.close,
    dismiss: function () { BP.dismiss(); },
    render: BP.render,
    newProject: BP.newProject,
    importFootprints: BP.importFootprints,
    delProject: BP.delProject,
    setTab: BP.setTab,
    _comp: _comp,
    _live: _live,
    _commit: _commit,
    toggleLayer: BP.toggleLayer,
    pickMember: BP.pickMember,
    pickGatePart: BP.pickGatePart,
    addGate: BP.addGate, delGate: BP.delGate, setGate: BP.setGate,
    addComp: BP.addComp,
    gateView: BP.gateView, gate3dView: BP.gate3dView, gate3dReset: BP.gate3dReset,
    _rebar: BP._rebar, _rebarBind: BP._rebarBind, _gateRebarBind: BP._gateRebarBind,
    addLiving: BP.addLiving, delLiving: BP.delLiving, setLiving: BP.setLiving,
    boqMode: BP.boqMode, boqEx: BP.boqEx, boqExG: BP.boqExG, boqSet: BP.boqSet,
    boqReset: BP.boqReset, boqDel: BP.boqDel, boqAdd: BP.boqAdd,
    swapTo: BP.swapTo,
    closeSwap: BP.closeSwap,
    checkMember: BP.checkMember,
    layersAll: BP.layersAll,
    layersFrame: BP.layersFrame,
    applyModel: BP.applyModel,
    toModelStart: BP.toModelStart, toModelSave: BP.toModelSave, toModelCancel: BP.toModelCancel, delMyModel: BP.delMyModel,
    view3d: BP.view3d,
    resetView: BP.resetView,
    tool3d: BP.tool3d,
    setSource: BP.setSource,
    axis3d: BP.axis3d,
    markText: BP.markText,
    markDel: BP.markDel,
    freeAdd: BP.freeAdd,
    freeSet: BP.freeSet,
    freeDel: BP.freeDel,
    freeDup: BP.freeDup,
    freeSel: BP.freeSel,
    sun: BP.sun,
    openCatalog: BP.openCatalog,
    startFootprint: BP.startFootprint,
    startRect: BP.startRect,
    placeFromDims: BP.placeFromDims,
    dimsFromRect: BP.dimsFromRect,
    geApply: BP.geApply,
    geRot: BP.geRot,
    geRedraw: BP.geRedraw,
    geArm: BP.geArm,
    geSave: BP.geSave,
    geCancel: BP.geCancel,
    finishFootprint: BP.finishFootprint,
    cancelFootprint: BP.cancelFootprint,
    undoPoint: BP.undoPoint,
    ptArm: BP.ptArm,
    addSegment: BP.addSegment,
    exactRect: BP.exactRect,
    zoomTo: zoomTo,
    useFootprint: useFootprint,
    printProject: printProject,
    printQuantities: function (id) { printProject(id, { stages: false }); },
    toOrder: toOrder,
    listForImport: listForImport,
    exportForQuote: exportForQuote,
    quoteScope: quoteScope,
    viewToQuote: BP.viewToQuote,
    fileToQuote: BP.fileToQuote,
    cutPieces: function (id) { return BP.loadAll().then(function () { var p = BP.projById(id); return p ? BP.cutPieces(p) : []; }); },
    saveNow: saveNow,
    takeoff: BP.takeoff,
    geom: BP.geom,
    _set: _set,
    _comp: _comp,
    _dim: _dim,
    _prof: _prof,
    _addProf: _addProf,
    _delProf: _delProf,
    _saveCat: _saveCat,
    applySteelPrice: applySteelPrice
  };
  // Ownership (Oct 2026): every handler that changes a project takes the
  // project id first. Wrapped here, at the one place they are registered,
  // so someone else's project cannot be changed from any onclick — the
  // "only your own items" toast instead. (BP.saveP() additionally puts back
  // any change to a foreign project before it writes.)
  var BY_ID = ['_comp', '_live', '_commit', '_set', '_dim', 'addGate', 'delGate', 'setGate', 'addComp',
               '_rebar', 'addLiving', 'delLiving', 'setLiving', 'boqEx', 'boqExG', 'boqSet', 'boqReset',
               'boqDel', 'boqAdd', 'applyModel', 'toModelStart', 'toModelSave', 'setSource', 'markText',
               'markDel', 'freeAdd', 'freeSet', 'freeDel', 'freeDup', 'sun', 'startFootprint', 'startRect',
               'placeFromDims', 'dimsFromRect', 'geSave', 'useFootprint', 'pushToMaint', 'newMaint', 'delProject'];
  BY_ID.forEach(function (k) {
    var fn = API[k];
    if (typeof fn !== 'function') return;
    API[k] = function (id) {
      if (!BP.guardP(id)) return false;
      return fn.apply(this, arguments);
    };
  });
  // Handlers that act on the project on screen rather than taking its id.
  var saveNowRaw = API.saveNow;
  API.saveNow = function () {
    if (BP._open && !BP.guardP(BP._open)) return false;
    return saveNowRaw.apply(this, arguments);
  };
  Object.keys(API).forEach(function (k) { BuildPlan[k] = API[k]; });

})(BuildPlanInternals);
