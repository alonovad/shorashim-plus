/* buildplan-ui.js — the modal: tabs, panels, 3D view, sketch, gates, accommodation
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
  //  UI
  // ══════════════════════════════════════════════════════════════════
  BP.isOpen = function isOpen() { return !!document.getElementById('bpRoot'); };
  BP.close = function close() {
    var m = document.getElementById('modalContainer');
    if (m) m.innerHTML = '';
  };
  // The sheet's ✕ button. BP.close() stays a plain close because the map
  // and living-unit hand-offs call it on purpose; only the button returns
  // to the maintenance list when that is where construction was opened.
  BP.dismiss = function dismiss() {
    if (window.ModalReturn) ModalReturn.dismiss('buildplan'); else BP.close();
  };
  // Same cure as agriplan: _dim() repaints on every slider tick, and a
  // wholesale innerHTML swap resets scrollTop, so dragging a slider halfway
  // down the sheet would fling the view back to the top mid-drag.
  BP.paint = function paint(h) {
    var m = document.getElementById('modalContainer');
    if (!m) return;
    // Three things have to survive a repaint or the sheet feels like it
    // resets under you: the backdrop scroll, the controls-column scroll,
    // and which accordions were open.
    var back = document.querySelector('.bp-back');
    var pane = document.querySelector('.bp-pane');
    var backTop = back ? back.scrollTop : 0;
    var paneTop = pane ? pane.scrollTop : 0;
    // Accordions are remembered by their title, not their position: a
    // section that appears or disappears (truss, girder, door…) shifted the
    // indices and opened the wrong panels after every structural change.
    var openAcc = [], seenAcc = [];
    function accKey(d) { var sm = d.querySelector('summary'); return sm ? sm.textContent.trim() : ''; }
    document.querySelectorAll('.bp-acc').forEach(function (d) {
      seenAcc.push(accKey(d));
      if (d.open) openAcc.push(accKey(d));
    });
    var act = document.activeElement;
    var actId = (act && act.id) ? act.id : null;
    var caret = (act && act.selectionStart != null) ? act.selectionStart : null;

    m.innerHTML = h;

    var nBack = document.querySelector('.bp-back');
    var nPane = document.querySelector('.bp-pane');
    // Accordions first, scroll second: restoring the scroll into a sheet
    // whose panels are still collapsed clamps it short — the jump.
    if (seenAcc.length) {
      var accs = document.querySelectorAll('.bp-acc');
      accs.forEach(function (d) {
        var k2 = accKey(d);
        if (seenAcc.indexOf(k2) >= 0) d.open = openAcc.indexOf(k2) >= 0;   // new panels keep their default
      });
    }
    if (nBack && backTop) nBack.scrollTop = backTop;
    if (nPane && paneTop) nPane.scrollTop = paneTop;
    if (actId) {
      var back2 = document.getElementById(actId);
      if (back2 && back2.focus) {
        back2.focus();
        if (caret != null && back2.setSelectionRange) {
          try { back2.setSelectionRange(caret, caret); } catch (e) {}
        }
      }
    }
  };
  // Which view is on screen. Without this, saving a price fired the
  // Firestore listener, repaint() found no open project, and dropped the
  // user back to the project list mid-edit — every single keystroke.
  BP._view = 'list';

  BP.repaint = function repaint() {
    if (BP._view === 'catalog') { BP.openCatalog(); return; }
    if (BP._open && BP.projById(BP._open)) BP.open(BP._open); else BP.render();
  };

  function ensureCss() {
    if (document.getElementById('bpCss')) return;
    var st = document.createElement('style');
    st.id = 'bpCss';
    st.textContent =
      '.bp-back{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9000;overflow:auto;padding:14px;}' +
      '.bp-sheet{max-width:1240px;margin:0 auto;background:var(--surface,#fff);color:var(--text,#222);' +
        'border-radius:16px;padding:16px;box-shadow:0 10px 40px rgba(0,0,0,.35);}' +
      '.bp-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;' +
        'margin-bottom:12px;padding-bottom:10px;border-bottom:2px solid var(--border,#e0e0e0);flex-wrap:wrap;}' +
      '.bp-head h3{margin:0;font-weight:800;font-size:1.05rem;}' +
      '.bp-bar{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;}' +
      '.bp-btn{padding:9px 13px;border:none;border-radius:10px;background:var(--primary,#2d6a4f);' +
        'color:#fff;font-family:inherit;font-weight:700;font-size:.84rem;cursor:pointer;}' +
      '.bp-btn.ghost{background:var(--surface-glass,#eef1ee);color:var(--text,#333);}' +
      '.bp-btn.warn{background:#c62828;}' +
      '.bp-btn.on{outline:2px solid var(--accent,#ff9f43);}' +
      '.bp-card{background:var(--surface-glass,#f5f7f5);border-radius:12px;padding:12px;margin-bottom:10px;}' +
      '.bp-draw{background:rgba(0,0,0,.18);border-radius:12px;padding:10px;}' +
      '.bp-in{padding:7px;border-radius:8px;border:1px solid var(--border,#ccc);font-family:inherit;' +
        'font-size:.82rem;background:var(--surface,#fff);color:var(--text,#222);width:100%;}' +
      '.bp-lbl{font-size:.7rem;color:var(--text-muted,#888);font-weight:700;margin-bottom:2px;}' +
      '.bp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;}' +
      '.bp-rng{width:100%;accent-color:var(--primary,#2d6a4f);}' +
      '.bp-tot{display:flex;justify-content:space-between;gap:8px;padding:5px 0;font-size:.84rem;' +
        'border-bottom:1px solid var(--border,#eee);}' +
      '.bp-empty{text-align:center;color:var(--text-muted,#999);padding:18px;font-size:.86rem;}' +
      // Two columns on a wide screen: the model stays put on the left while
      // the controls scroll on the right. On a phone it collapses to one
      // column with the viewer stuck to the top — either way the drawing is
      // always on screen, because it is the feedback for every control.
      '.bp-split{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(300px,1fr);gap:12px;align-items:start;}' +
      '.bp-stick{position:sticky;top:8px;z-index:3;}' +
      '.bp-pane{max-height:calc(100vh - 168px);overflow-y:auto;overscroll-behavior:contain;' +
        '-webkit-overflow-scrolling:touch;padding-inline-end:6px;padding-bottom:28px;}' +
      '.bp-pane::-webkit-scrollbar{width:10px;}' +
      '.bp-pane::-webkit-scrollbar-thumb{background:var(--border,#bbb);border-radius:6px;}' +
      '.bp-acc{background:var(--surface-glass,#f5f7f5);border-radius:12px;margin-bottom:8px;overflow:hidden;}' +
      '.bp-acc>summary{cursor:pointer;padding:10px 12px;font-weight:800;font-size:.85rem;list-style:none;' +
        'display:flex;justify-content:space-between;align-items:center;}' +
      '.bp-acc>summary::-webkit-details-marker{display:none;}' +
      '.bp-acc>summary::after{content:"\\25be";opacity:.6;}' +
      '.bp-acc[open]>summary::after{content:"\\25b4";}' +
      '.bp-acc>div{padding:0 12px 12px;}' +
      '.bp-layer{display:flex;align-items:center;gap:7px;padding:5px 8px;border-radius:8px;' +
        'font-size:.8rem;cursor:pointer;background:var(--surface,#fff);margin-bottom:4px;}' +
      '.bp-layer.off{opacity:.4;}' +
      '.bp-sw{width:12px;height:12px;border-radius:3px;flex:none;}' +
      '.bp-read{display:flex;justify-content:space-between;font-size:.78rem;padding:3px 0;' +
        'border-bottom:1px solid var(--border,#eee);}' +
      '.bp-read b{color:var(--accent,#ff9f43);}' +
      '@media(max-width:900px){.bp-split{grid-template-columns:1fr;}' +
        '.bp-pane{max-height:none;overflow:visible;}}' +
      '@media(max-width:640px){.bp-grid{grid-template-columns:1fr 1fr;}}';
    document.head.appendChild(st);
  }

  BP.shell = function shell(title, bar, body) {
    ensureCss();
    return '<div class="bp-back" id="bpRoot"><div class="bp-sheet">' +
      '<div class="bp-head"><div><h3>' + title + '</h3></div>' +
      '<button class="bp-btn ghost" onclick="BuildPlan.dismiss()">\u2715 ' +
        BP.tt('סגור', 'ปิด', 'إغلاق') + '</button></div>' +
      '<div class="bp-bar">' + bar + '</div>' + body + '</div></div>';
  };

  BP.openModule = function openModule() {
    if (!BP.isManager()) { BP.toast('\u26d4 ' + BP.tt('אין הרשאה', 'ไม่มีสิทธิ์', 'لا صلاحية')); return; }
    BP.loadAll().then(function () { BP.listen(); BP.drawFootprints(); BP._open = null; BP.render(); });
  };

  BP.render = function render() {
    BP._view = 'list';
    BP._open = null;
    BP._v3d = null;
    var bar =
      '<button class="bp-btn" onclick="BuildPlan.newProject(\'shed\')">\ud83c\udfd7 ' +
        BP.tt('סככה חדשה', 'โรงเรือนใหม่', 'سقيفة جديدة') + '</button>' +
      '<button class="bp-btn" onclick="BuildPlan.newProject(\'slab\')">\ud83e\uddf1 ' +
        BP.tt('משטח בטון', 'พื้นคอนกรีต', 'سطح خرساني') + '</button>' +
      '<button class="bp-btn ghost" onclick="BuildPlan.openCatalog()">\ud83d\udcd0 ' +
        BP.tt('קטלוג פרופילים', 'แคตตาล็อก', 'كتالوج') + '</button>' +
      '<button class="bp-btn ghost" onclick="Orders.open()">\ud83d\udce6 ' +
        BP.tt('הזמנות', 'ใบสั่งซื้อ', 'الطلبات') + '</button>' +
      (typeof Maintenance !== 'undefined'
        ? '<button class="bp-btn ghost" onclick="BuildPlan.backToMaint()">\ud83d\udd27 ' +
          BP.tt('חזרה לתחזוקה', 'กลับซ่อมบำรุง', 'رجوع للصيانة') + '</button>' : '');

    var body = '';
    if (!(BP.P.projects || []).length) {
      body = '<div class="bp-empty">' + BP.tt(
        'אין פרויקטים. פרויקט מוגדר במידות, מצויר אוטומטית, ומחשב כתב כמויות והזמנה.',
        'ยังไม่มีโครงการ', 'لا توجد مشاريع') + '</div>';
    }
    (BP.P.projects || []).slice().sort(function (a, b) { return b.createdAt - a.createdAt; })
      .forEach(function (p) {
        var rows = BP.takeoff(p), t = BP.takeoffTotals(rows);
        var g = p.type === 'slab' ? null : BP.geom(p.dims);
        var mine = BP.canEditP(p);
        var icon = p.type === 'slab' ? '\ud83e\uddf1' : (p.type === 'house' ? '\ud83c\udfe0' : '\ud83c\udfd7');
        body += '<div class="bp-card" style="cursor:pointer;" onclick="BuildPlan.card(' + p.id + ')">' +
          '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
            '<strong>' + icon + ' ' + BP.esc(p.name || BP.tt('ללא שם', 'ไม่มีชื่อ', 'بلا اسم')) + (mine ? '' : ' \ud83d\udd12') + '</strong>' +
            '<span style="font-size:.76rem;color:var(--text-muted,#888);">' + BP.typeLabel(p.type) + '</span>' +
          '</div>' +
          '<div style="font-size:.78rem;color:var(--text-muted,#888);margin-top:4px;">' +
            (g ? BP.n1(p.dims.span) + '\u00d7' + BP.n1(p.dims.length) + ' m \u00b7 ' + g.frames + ' ' +
                 BP.tt('מסגרות', 'เฟรม', 'إطارات') + ' \u00b7 ' + BP.n1(t.kg / 1000) + ' ' +
                 BP.tt('טון פלדה', 'ตันเหล็ก', 'طن حديد')
               : BP.n1(BP.slabArea(p)) + ' \u05de"\u05e8 \u00b7 ' + BP.n2(BP.slabArea(p) * p.dims.slabTh) + ' \u05de"\u05e7') +
            (t.cost ? ' \u00b7 ' + BP.money(t.cost) : '') +
            (p.footprint.length ? ' \u00b7 \ud83d\uddfa ' + BP.n1(p.footprintArea) + ' \u05de"\u05e8' : '') +
            (p.maintId ? ' \u00b7 \ud83d\udd27 ' + BP.esc(p.maintName || BP.tt('מקושר','เชื่อม','مرتبط')) : '') +
          '</div>' +
          '<div style="display:flex;gap:6px;margin-top:8px;" onclick="event.stopPropagation()">' +
            (p.footprint.length
              ? '<button class="bp-btn ghost" style="padding:5px 10px;font-size:.74rem;" ' +
                  'onclick="BuildPlan.zoomTo(' + p.id + ')">\ud83d\udccd ' +
                  BP.tt('במפה', 'แผนที่', 'خريطة') + '</button>'
              : (mine ? '<button class="bp-btn ghost" style="padding:5px 10px;font-size:.74rem;" ' +
                  'onclick="BuildPlan.startRect(' + p.id + ')">\u25ad ' +
                  BP.tt('מקם', 'วาง', 'حدد') + '</button>' : '')) +
            '<button class="bp-btn ghost" style="padding:5px 10px;font-size:.74rem;" ' +
              'onclick="BuildPlan.openProject(' + p.id + ')">' +
              (mine ? '\u270f\ufe0f ' + BP.tt('ערוך', 'แก้ไข', 'تحرير')
                    : '\ud83d\udc41 ' + BP.tt('צפייה', 'ดู', 'عرض')) + '</button>' +
            (mine ? '<button class="bp-btn warn" style="padding:5px 10px;font-size:.74rem;" ' +
              'onclick="BuildPlan.delProject(' + p.id + ')">\ud83d\uddd1</button>' : '') +
          '</div></div>';
      });

    // our own models (from scanned plans), with a way to retire one
    if ((BP.P.myModels || []).length) {
      body += '<details class="bp-card"><summary style="cursor:pointer;font-weight:700;">\ud83d\udce6 ' +
        BP.tt('המודלים שלנו', 'โมเดลของเรา', 'نماذجنا') + ' (' + BP.P.myModels.length + ')</summary>' +
        BP.P.myModels.map(function (m) {
          var d = m.dims || {};
          return '<div style="display:flex;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid rgba(0,0,0,.06);font-size:.82rem;">' +
            '<span style="flex:1;"><b>' + BP.esc(m.name) + '</b> <span style="color:var(--text-muted,#888);">' +
              BP.n1(d.span) + '\u00d7' + BP.n1(d.length) + ' m \u00b7 ' + BP.n1(d.eaves) + ' m' + (m.from ? ' \u00b7 ' + BP.esc(m.from) : '') + '</span></span>' +
            ((!window.Own || Own.canEdit(m)) ? '<button class="bp-btn ghost" style="padding:3px 9px;font-size:.74rem;" onclick="BuildPlan.delMyModel(\'' + BP.esc(m.id) + '\')">\ud83d\uddd1</button>' : '') + '</div>';
        }).join('') +
        '<div style="font-size:.74rem;color:var(--text-muted,#888);margin-top:6px;">' +
          BP.tt('בוחרים אותם כמו כל דגם התחלתי, בלשונית השלד של פרויקט.', 'เลือกได้ในแท็บโครงสร้าง', 'تُختار كأي نموذج في تبويب الهيكل') + '</div></details>';
    }
    BP.paint(BP.shell('\ud83c\udfd7 ' + BP.tt('פרויקטי בנייה', 'โครงการก่อสร้าง', 'مشاريع البناء'), bar, body));
  };

  // A read-first summary, the same shape as a plot card: what it is, where
  // it is, what it will consume and what it will cost — before dropping the
  // user into a design surface full of sliders.
  BP.card = function card(id) {
    var p = BP.projById(id);
    if (!p) { BP.render(); return; }
    var rows = BP.takeoff(p), tot = BP.takeoffTotals(rows), con = BP.concrete(p);
    var g = p.type === 'slab' ? null : BP.geom(p.dims);
    var has = p.footprint && p.footprint.length >= 3;
    var mine = BP.canEditP(p);

    function line(k, v) {
      return '<div class="bp-tot"><span>' + k + '</span><strong>' + v + '</strong></div>';
    }

    var top = rows.slice().sort(function (a, b) {
      var pa = BP.profByName(a.name), pb = BP.profByName(b.name);
      return ((pb && pb.price ? b.qty*pb.price : 0)) - ((pa && pa.price ? a.qty*pa.price : 0));
    }).slice(0, 6).map(function (r) {
      return '<div class="bp-tot" style="font-size:.8rem;"><span>' + BP.esc(BP.dsp(r.name)) +
        '</span><span>' + BP.n1(r.qty) + ' ' + BP.esc(BP.dsp(r.unit)) + '</span></div>';
    }).join('');

    var body =
      (!mine && window.Own ? Own.lockHtml(p) : '') +
      '<div class="bp-card">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
          '<div><div style="font-weight:800;font-size:1.05rem;">' +
            BP.esc(p.name || BP.typeLabel(p.type)) + '</div>' +
            '<div style="font-size:.8rem;color:var(--text-muted,#888);">' + BP.typeLabel(p.type) +
            (p.client ? ' \u00b7 ' + BP.esc(p.client) : '') + '</div></div>' +
          '<div style="font-size:.76rem;color:var(--text-muted,#888);text-align:end;">' +
            new Date(p.createdAt).toLocaleDateString('he-IL') +
            (p.createdBy ? '<br>' + BP.esc(window.Own ? Own.creatorName(p) : p.createdBy) : '') + '</div>' +
        '</div>' +
      '</div>' +

      '<div class="bp-card">' +
        (g ? line(BP.tt('מידות', 'ขนาด', 'الأبعاد'),
              BP.n1(p.dims.span) + ' \u00d7 ' + BP.n1(p.dims.length) + ' m') +
             line(BP.tt('גובה עמוד / רכס', 'สูงเสา/สัน', 'ارتفاع العمود/القمة'),
              BP.n1(p.dims.eaves) + ' / ' + BP.n1(g.ridgeH) + ' m') +
             line(BP.tt('מסגרות', 'เฟรม', 'إطارات'),
              g.frames + ' @ ' + BP.n1(g.actualBay) + ' m') +
             line(BP.tt('שטח מקורה', 'พื้นที่คลุม', 'المساحة المغطاة'), BP.n1(g.footprint) + ' \u05de"\u05e8') +
             line(BP.tt('משקל פלדה', 'น้ำหนักเหล็ก', 'وزن الحديد'),
              BP.n1(tot.kg) + ' kg \u00b7 ' + BP.n2(tot.kg/1000) + ' ' + BP.tt('טון', 'ตัน', 'طن'))
           : line(BP.tt('שטח', 'พื้นที่', 'المساحة'), BP.n1(BP.slabArea(p)) + ' \u05de"\u05e8') +
             line(BP.tt('עובי', 'ความหนา', 'السماكة'), p.dims.slabTh + ' m')) +
        line(BP.tt('בטון', 'คอนกรีต', 'خرسانة'), BP.n2(con.total) + ' \u05de"\u05e7') +
        line(BP.tt('עלות חומרים', 'ต้นทุนวัสดุ', 'تكلفة المواد'), BP.money(tot.cost)) +
        (tot.unpriced ? '<div style="font-size:.74rem;color:#e65100;">\u26a0\ufe0f ' + tot.unpriced +
          ' ' + BP.tt('פריטים ללא מחיר', 'ไม่มีราคา', 'بدون سعر') + '</div>' : '') +
      '</div>' +

      '<div class="bp-card"><div class="bp-lbl" style="margin-bottom:4px;">\ud83d\uddfa ' +
        BP.tt('מיקום', 'ตำแหน่ง', 'الموقع') + '</div>' +
        (has
          ? line(BP.tt('שטח מסומן', 'พื้นที่ที่วาด', 'المساحة المرسومة'),
              BP.n1(p.footprintArea) + ' \u05de"\u05e8 (' + BP.n2(p.footprintArea/1000) + ' ' +
              BP.tt('דונם', 'ดูนัม', 'دونم') + ')') +
            '<button class="bp-btn" style="margin-top:6px;" onclick="BuildPlan.zoomTo(' + p.id + ')">' +
              '\ud83d\udccd ' + BP.tt('הצג את אתר הבנייה במפה', 'ดูบนแผนที่', 'عرض الموقع على الخريطة') +
            '</button>'
          : '<div style="font-size:.82rem;color:var(--text-muted,#999);">' +
              BP.tt('הפרויקט לא ממוקם על המפה.', 'ยังไม่ได้กำหนดตำแหน่ง', 'لم يُحدَّد الموقع') + '</div>' +
            (mine ? '<button class="bp-btn" style="margin-top:6px;" onclick="BuildPlan.startRect(' + p.id + ')">' +
              '\u25ad ' + BP.tt('סמן עכשיו', 'วาดตอนนี้', 'ارسم الآن') + '</button>' : '')) +
      '</div>' +

      (p.maintId ? '<div class="bp-card"><div class="bp-lbl" style="margin-bottom:4px;">\ud83d\udd27 ' +
        BP.tt('פרויקט תחזוקה', 'โครงการซ่อมบำรุง', 'مشروع الصيانة') + '</div>' +
        '<div class="bp-tot" style="border:none;"><span>' + BP.esc(p.maintName || '\u2014') + '</span>' +
        '<button class="bp-btn ghost" style="padding:4px 10px;font-size:.74rem;" ' +
          'onclick="BuildPlan.openMaint(' + p.maintId + ')">' +
          BP.tt('פתח', 'เปิด', 'فتح') + '</button></div></div>' : '') +

      (top ? '<div class="bp-card"><div class="bp-lbl" style="margin-bottom:4px;">' +
        BP.tt('פריטים עיקריים', 'วัสดุหลัก', 'المواد الرئيسية') + '</div>' + top + '</div>' : '') +

      (p.notes ? '<div class="bp-card" style="font-size:.84rem;">' + BP.esc(p.notes) + '</div>' : '') +

      (window.Comments ? Comments.block('project:' + p.id, p.name || BP.typeLabel(p.type)) : '');

    var bar =
      '<button class="bp-btn" onclick="BuildPlan.openProject(' + p.id + ')">' +
        (mine ? '\u270f\ufe0f ' + BP.tt('ערוך ותכנן', 'แก้ไข', 'تحرير')
              : '\ud83d\udc41 ' + BP.tt('צפייה בפרויקט', 'ดูโครงการ', 'عرض المشروع')) + '</button>' +
      '<button class="bp-btn ghost" onclick="BuildPlan.printProject(' + p.id + ')">\ud83d\udda8 ' +
        BP.tt('הדפסה מלאה', 'พิมพ์เต็ม', 'طباعة كاملة') + '</button>' +
      '<button class="bp-btn ghost" onclick="BuildPlan.printQuantities(' + p.id + ')">\ud83e\uddfe ' +
        BP.tt('כתב כמויות בלבד', 'เฉพาะรายการวัสดุ', 'الكميات فقط') + '</button>' +
      '<button class="bp-btn ghost" onclick="BuildPlan.toOrder(' + p.id + ')">\ud83d\udce6 ' +
        BP.tt('צור הזמנה', 'ใบสั่งซื้อ', 'إنشاء طلب') + '</button>' +
      (mine ? '<button class="bp-btn warn" onclick="BuildPlan.delProject(' + p.id + ')">\ud83d\uddd1 ' +
        BP.tt('מחק', 'ลบ', 'حذف') + '</button>' : '') +
      '<button class="bp-btn ghost" onclick="BuildPlan.render()">\u21a9 ' +
        BP.tt('חזרה', 'กลับ', 'رجوع') + '</button>';

    BP.paint(BP.shell((p.type === 'slab' ? '\ud83e\uddf1 ' : '\ud83c\udfd7 ') +
      BP.esc(p.name || BP.typeLabel(p.type)), bar, body));
  };

  BP.newProject = function newProject(type) {
    var u = window.currentUser || {};
    var raw = { id: BP.uid(), type: type || 'shed', createdAt: Date.now(), name: BP.typeLabel(type || 'shed') };
    if (window.Own) Own.stamp(raw); else raw.createdBy = u.username || '';
    var p = BP.normProject(raw);
    BP.P.projects.push(p);
    BP.saveP();
    BP.open(p.id);
  };

  // Footprints brought in from the plot import (a KML, a walked GPS track,
  // a traced image) become construction projects instead of plots: one
  // project per outline, the outline as its footprint. A four-cornered,
  // roughly right-angled outline also sets the building's span (short side)
  // and length (long side), so the design starts from the measured site.
  // items: [{ name, ring:[{lat,lng}] }]. Resolves { ok, ids }.
  BP.importFootprints = function importFootprints(items, type, client) {
    if (!BP.isManager()) {
      BP.toast('\u26d4 ' + BP.tt('אין הרשאה', 'ไม่มีสิทธิ์', 'لا صلاحية'));
      return Promise.resolve({ ok: false, ids: [] });
    }
    type = (type === 'slab' || type === 'house') ? type : 'shed';
    return BP.loadAll().then(function () {
      var ids = [];
      (items || []).forEach(function (it) {
        var ring = (it.ring || []).map(function (c) { return { lat: Number(c.lat) || 0, lng: Number(c.lng) || 0 }; });
        if (ring.length > 3 && ring[0].lat === ring[ring.length - 1].lat && ring[0].lng === ring[ring.length - 1].lng) ring.pop();
        if (ring.length < 3) return;
        var area = (window.MapAccess && MapAccess.areaFromLatLngs) ? MapAccess.areaFromLatLngs(ring) : 0;
        var raw = { id: BP.uid(), type: type, createdAt: Date.now(),
                    name: String(it.name || '').trim() || BP.typeLabel(type),
                    client: String(client || '').trim(), footprint: ring, footprintArea: area };
        var sides = rectSides(ring);
        if (sides) raw.dims = { span: BP.n1(sides[0]), length: BP.n1(sides[1]) };
        if (window.Own) Own.stamp(raw); else raw.createdBy = (window.currentUser || {}).username || '';
        var p = BP.normProject(raw);
        BP.P.projects.push(p);
        ids.push(p.id);
      });
      if (ids.length) BP.saveP();
      return { ok: ids.length > 0, ids: ids };
    });
  };
  // [short, long] in metres for a four-corner ring whose corners are all
  // within 8 degrees of square; otherwise null.
  function rectSides(ring) {
    if (ring.length !== 4) return null;
    var lat0 = ring[0].lat * Math.PI / 180;
    var xy = ring.map(function (c) { return [c.lng * 111320 * Math.cos(lat0), c.lat * 110574]; });
    var len = [], i;
    for (i = 0; i < 4; i++) {
      var a = xy[(i + 3) % 4], b = xy[i], c = xy[(i + 1) % 4];
      var u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]];
      var lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
      if (!lu || !lv) return null;
      var ang = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180 / Math.PI;
      if (Math.abs(ang - 90) > 8) return null;
      len.push(lv);
    }
    var s1 = (len[0] + len[2]) / 2, s2 = (len[1] + len[3]) / 2;
    return s1 <= s2 ? [s1, s2] : [s2, s1];
  }

  BP.delProject = function delProject(id) {
    var before = BP.projById(id);
    if (!before) { BP.render(); return; }
    if (!BP.isManager()) { BP.toast('\u26d4 ' + BP.tt('אין הרשאה', 'ไม่มีสิทธิ์', 'لا صلاحية')); return; }
    if (!BP.guardP(before)) return;
    var ok = (typeof window.confirm === 'function')
      ? window.confirm(BP.tt('למחוק את הפרויקט?', 'ลบโครงการ?', 'حذف المشروع؟')) : true;
    if (!ok) return;
    // Drop the view state too, or a later project could inherit this one's
    // hidden layers.
    _v3dState = null; _v3dFor = null;
    BP.P.projects = (BP.P.projects || []).filter(function (p) { return p.id !== id; });
    BP.saveP();
    if (window.Audit && Audit.log) Audit.log('delete', 'buildplan', String(id), { before: before });
    BP.render();
  };

  BP.setTab = function setTab(t) {
    if (BP._v3d && BP._open && _v3dFor === BP._open) { try { _v3dState = BP._v3d.getState(); } catch (e) {} }
    BP._tab = t;
    if (BP._open) BP.open(BP._open);
  };

  BP.open = function open(id) {
    if (window.ModalReturn) ModalReturn.enter('buildplan');
    var p = BP.projById(id);
    if (!p) { BP.render(); return; }
    // Grab the view before paint() destroys the canvas. Switching to a
    // different project starts fresh — carrying one building's camera onto
    // another that is a tenth the size would frame empty sky.
    if (BP._v3d && _v3dFor === id) { try { _v3dState = BP._v3d.getState(); } catch (e) {} }
    else if (_v3dFor !== id) { _v3dState = null; }
    // The plan tab's viewer keeps its own camera the same way; drop the
    // canvas before paint() replaces the host under it.
    if (BP.planDestroy) BP.planDestroy();
    if (typeof Frame !== 'undefined') Frame.destroy();
    BP._view = 'project';
    BP._open = id;
    // Someone else's project opens read-only: view and comment.
    var editable = BP.canEditP(p);
    var d = p.dims;
    var rows = BP.takeoff(p), tot = BP.takeoffTotals(rows);

    // 'מודל' was a tab you had to walk through even on a job that is one
    // gate and nothing else — it held the shed sliders, and a gate has no
    // span, pitch or bay. It is now named for what it is, and it is absent
    // when the project contains no structure and no slab to design.
    // Components are added from the dropdown in the header instead, which
    // is also where a shed gets switched back on.
    // A project built from drawings has no sliders to show: the structure
    // lives in the plan's model, and the design tab would offer a second,
    // contradictory version of the same building.
    var fromPlan = p.source === 'plan';
    var hasModel = !fromPlan && ((p.hasStruct !== false) || (p.hasSlab !== false) || p.type === 'slab');
    var tabList = ['design', 'gates', 'living', 'plan', 'materials', 'ledger', 'site'];
    if (!hasModel) {
      tabList = tabList.filter(function (t) { return t !== 'design'; });
      if (BP._tab === 'design') BP._tab = fromPlan ? 'plan' : ((p.gates || []).length ? 'gates' : 'materials');
    }
    var tabs = tabList.map(function (t) {
      var lbl = t === 'design' ? '\ud83c\udfd7 ' + BP.tt('סככה / שלד', 'โครงสร้าง', 'الهيكل')
              : t === 'gates' ? '\ud83d\udea7 ' + BP.tt('שערים', 'ประตู', 'بوابات') +
                  ((p.gates || []).length ? ' (' + p.gates.length + ')' : '')
              : t === 'living' ? '\ud83c\udfe0 ' + BP.tt('מגורים', 'ที่พัก', 'سكن') +
                  ((p.living && p.living.people) ? ' (' + p.living.people + ')' : '')
              : t === 'plan' ? '\ud83d\udcd0 ' + BP.tt('תוכנית קונסטרוקטור', 'แบบวิศวกร', 'مخطط المهندس') +
                  ((p.plan && p.plan.elements && p.plan.elements.length) ? ' (' + p.plan.elements.length + ')' : '')
              : t === 'materials' ? '\ud83e\uddfe ' + BP.tt('כתב כמויות', 'รายการวัสดุ', 'الكميات')
              : t === 'ledger' ? '\ud83d\udcd6 ' + BP.tt('יומן מעקב', 'บันทึกงาน', 'سجل المتابعة')
              : '\ud83d\uddfa ' + BP.tt('מיקום במפה', 'ตำแหน่ง', 'الموقع');
      return '<button class="bp-btn ' + (BP._tab === t ? 'on' : 'ghost') +
        '" onclick="BuildPlan.setTab(\'' + t + '\')">' + lbl + '</button>';
    }).join('') +
    // One tab per model built from an engineer's document, named after the
    // file. The id rides in the tab key so setTab/open need no new state.
    (p.models || []).map(function (mm) {
      var t = 'm:' + mm.id, nm = String(mm.name || '').replace(/\.[a-z0-9]{2,4}$/i, '');
      if (nm.length > 26) nm = nm.slice(0, 25) + '\u2026';
      return '<button class="bp-btn ' + (BP._tab === t ? 'on' : 'ghost') +
        '" onclick="BuildPlan.setTab(\'' + t + '\')">\ud83e\uddca ' + BP.esc(nm) + '</button>';
    }).join('');
    // A model tab whose model was deleted falls back to the plan tab.
    if (String(BP._tab).indexOf('m:') === 0 &&
        !(p.models || []).some(function (mm) { return 'm:' + mm.id === BP._tab; })) BP._tab = 'plan';

    // What is in this project. Shown before anything else, because it
    // decides which of the tabs below actually mean anything.
    var comps = '<div class="bp-card">' +
      '<div class="bp-lbl" style="margin-bottom:6px;">' +
        BP.tt('מה כולל הפרויקט', 'โครงการนี้ประกอบด้วย', 'مكوّنات المشروع') + '</div>' +
      BP.srcPick(p) +
      '<div style="display:flex;gap:14px;flex-wrap:wrap;font-size:.84rem;">' +
        // the frame of a plan project is the scanned model, so only the
        // slab can be switched here
        '<label style="display:inline-flex;gap:6px;align-items:center;' + (fromPlan ? 'opacity:.5;pointer-events:none;' : '') + '">' +
          '<input type="checkbox"' + ((fromPlan ? (p.models || []).length > 0 : p.hasStruct !== false) ? ' checked' : '') +
          ' onchange="BuildPlan._comp(' + id + ',\'hasStruct\',this.checked)"> \ud83c\udfd7 ' +
          (fromPlan ? BP.tt('שלד מהתוכנית', 'โครงจากแบบ', 'هيكل من المخطط') : BP.tt('סככה / שלד', 'โครงสร้าง', 'هيكل')) + '</label>' +
        '<label style="display:inline-flex;gap:6px;align-items:center;">' +
          '<input type="checkbox"' + ((fromPlan ? p.planSlab : p.hasSlab !== false) ? ' checked' : '') +
          ' onchange="BuildPlan._comp(' + id + ',\'' + (fromPlan ? 'planSlab' : 'hasSlab') + '\',this.checked)"> \ud83e\uddf1 ' +
          BP.tt('משטח בטון', 'พื้นคอนกรีต', 'سطح خرساني') + '</label>' +
        '<span style="display:inline-flex;gap:6px;align-items:center;opacity:.75;">\ud83d\udea7 ' +
          BP.tt('שערים', 'ประตู', 'بوابات') + ': ' + ((p.gates || []).length) + '</span>' +
        '<span style="display:inline-flex;gap:6px;align-items:center;opacity:.75;">\ud83c\udfe0 ' +
          BP.tt('מגורים', 'ที่พัก', 'سكن') + ': ' +
          ((p.living && p.living.people) ? p.living.people + ' ' + BP.tt('אנשים','คน','أشخاص')
                                          : BP.tt('ללא','ไม่มี','بدون')) + '</span>' +
      '</div>' +
      // One list of everything a project can contain. Adding a gate used
      // to mean finding the gates tab and pressing a plus inside it;
      // turning a shed back on meant finding a checkbox in a third place.
      '<div style="margin-top:8px;max-width:280px;">' +
        '<select class="bp-in" onchange="BuildPlan.addComp(' + id + ',this.value);this.value=\'\';">' +
          '<option value="">\u2795 ' +
            BP.tt('הוסף לפרויקט…', 'เพิ่มในโครงการ…', 'إضافة للمشروع…') + '</option>' +
          (p.hasStruct === false ? '<option value="struct">\ud83c\udfd7 ' +
            BP.tt('סככה / שלד', 'โครงสร้าง', 'هيكل') + '</option>' : '') +
          ((fromPlan ? !p.planSlab : p.hasSlab === false) ? '<option value="slab">\ud83e\uddf1 ' +
            BP.tt('משטח בטון', 'พื้นคอนกรีต', 'سطح خرساني') + '</option>' : '') +
          '<option value="gate">\ud83d\udea7 ' +
            BP.tt('שער', 'ประตู', 'بوابة') + '</option>' +
          (!(p.living && p.living.people) ? '<option value="living">\ud83c\udfe0 ' +
            BP.tt('יחידת מגורים', 'ที่พัก', 'وحدة سكن') + '</option>' : '') +
        '</select>' +
      '</div>' +
      (p.hasStruct === false && !fromPlan
        ? '<div style="font-size:.75rem;color:var(--accent,#ff9f43);margin-top:8px;">\u26a0\ufe0f ' +
          BP.tt('ללא שלד — כתב הכמויות לא כולל פלדה, חיפוי או יסודות.',
             'ไม่มีโครงสร้าง', 'بدون هيكل') + '</div>'
        : '') +
      (fromPlan && p.planSlab ? planSlabPanel(p) : '') +
      (fromPlan ? toModelPanel(p) : '') +
    '</div>';

    var body = (editable ? '' : (window.Own ? Own.lockHtml(p) : '') +
        (window.Comments ? Comments.block('project:' + id, p.name || BP.typeLabel(p.type)) : '')) +
      '<div class="' + (editable ? '' : 'bp-ro') + '">' +
      comps + '<div class="bp-card">' +
      '<div class="bp-grid">' +
        '<div><div class="bp-lbl">' + BP.tt('שם', 'ชื่อ', 'الاسم') + '</div>' +
          '<input class="bp-in" value="' + BP.esc(p.name) + '" ' +
          'oninput="BuildPlan._set(' + id + ',\'name\',this.value)"></div>' +
        '<div><div class="bp-lbl">' + BP.tt('לקוח / משק', 'ลูกค้า', 'العميل') + '</div>' +
          '<input class="bp-in" value="' + BP.esc(p.client) + '" ' +
          'oninput="BuildPlan._set(' + id + ',\'client\',this.value)"></div>' +
      '</div></div></div>' + '<div class="bp-bar">' + tabs + '</div>' +
      '<div class="' + (editable ? '' : 'bp-ro') + '">';

    if (BP._tab === 'design')      body += designTab(p);
    else if (BP._tab === 'gates')  body += gatesTab(p);
    else if (BP._tab === 'living') body += livingTab(p);
    else if (BP._tab === 'plan')   body += (BP.planTab ? BP.planTab(p) : '');
    else if (String(BP._tab).indexOf('m:') === 0 && typeof Frame !== 'undefined')
      body += Frame.tab(p, String(BP._tab).slice(2));
    else if (BP._tab === 'materials') body += matTab(p, rows, tot);
    // Lazily, because the journal is its own Firestore document and is only
    // worth a read when somebody actually looks at it.
    else if (BP._tab === 'ledger') body += (BP.ledgerTab ? BP.ledgerTab(p) : '');
    else                        body += siteTab(p);
    body += '</div>';

    var bar =
      (editable ? '<button class="bp-btn" onclick="BuildPlan.saveNow()">\ud83d\udcbe ' +
        BP.tt('שמור', 'บันทึก', 'حفظ') + '</button>' : '') +
      '<button class="bp-btn ghost" onclick="BuildPlan.printProject(' + id + ')">\ud83d\udda8 ' +
        BP.tt('הדפסה מלאה', 'พิมพ์เต็ม', 'طباعة كاملة') + '</button>' +
      '<button class="bp-btn ghost" onclick="BuildPlan.printQuantities(' + id + ')">\ud83e\uddfe ' +
        BP.tt('כתב כמויות בלבד', 'เฉพาะรายการวัสดุ', 'الكميات فقط') + '</button>' +
      '<button class="bp-btn ghost" onclick="BuildPlan.toOrder(' + id + ')">\ud83d\udce6 ' +
        BP.tt('צור הזמנה', 'สร้างใบสั่งซื้อ', 'إنشاء طلب') + '</button>' +
      (editable ? '<button class="bp-btn warn" onclick="BuildPlan.delProject(' + id + ')">\ud83d\uddd1</button>' : '') +
      '<button class="bp-btn ghost" onclick="BuildPlan.render()">\u21a9 ' +
        BP.tt('חזרה', 'กลับ', 'رجوع') + '</button>';

    BP.paint(BP.shell((p.type === 'slab' ? '\ud83e\uddf1 ' : '\ud83c\udfd7 ') +
      BP.esc(p.name || BP.typeLabel(p.type)), bar, body));
    if (BP._tab === 'site') BP.linkPanel(p);
    if (BP._tab === 'gates') mountGates(p);
    if (BP._tab === 'living' && typeof LivingEdit !== 'undefined') LivingEdit.mount(p);
    if (BP._tab === 'plan' && BP.planMount) BP.planMount(p);
    if (String(BP._tab).indexOf('m:') === 0 && typeof Frame !== 'undefined') Frame.mount(p, String(BP._tab).slice(2));
    if (BP._tab === 'design') {
      if (p.type !== 'slab') mount3d(p);
      BP.refreshReadouts(p);
    }
    if (!editable) { BP.lockInputs(); setTimeout(BP.lockInputs, 300); }
  };

  // Read-only project: every form control inside the project's content is
  // disabled (handlers are guarded as well; this is so nothing looks
  // editable). The comment thread sits outside .bp-ro and stays live, and
  // so does anything marked data-own-ok — a form for records the viewer
  // makes themselves (a journal line), which are their own items.
  BP.lockInputs = function lockInputs() {
    document.querySelectorAll('#bpRoot .bp-ro input, #bpRoot .bp-ro select, #bpRoot .bp-ro textarea')
      .forEach(function (el) { if (!el.closest('[data-own-ok]')) el.disabled = true; });
  };

  // Gate drawings, like the 3D model, answer "what is that member" on
  // hover and on tap. Rebuilt after every paint because innerHTML replaces
  // the host nodes and the old listeners go with them.
  // The engineer's verdict, in the same shape the shed uses: one row per
  // member, the governing action, a utilisation bar, and a section that
  // would work when the current one does not. Red means the member is
  // overstressed — not "add a bit", but change it.
  function gateChecks(g, id, i) {
    if (typeof Gates === 'undefined' || !Gates.checks) return '';
    var rows = Gates.checks(g), any = false, h = '';
    rows.forEach(function (r) {
      if (!r.known) {
        h += '<div class="bp-read"><span>' + BP.esc(Gates.roleLabel(r.role)) + '</span>' +
          '<b style="color:var(--text-muted,#888);font-weight:600;">' +
          BP.tt('פרופיל לא מוכר — לא נבדק', 'ไม่รู้จักหน้าตัด', 'مقطع غير معروف') + '</b></div>';
        return;
      }
      any = any || !r.ok;
      var pct = Math.round(r.util * 100);
      var col = r.ok ? (r.util > 0.85 ? '#e0a020' : '#2d8a5f') : '#c0392b';
      h += '<div style="margin:6px 0;">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;font-size:.76rem;">' +
          '<span><b>' + BP.esc(Gates.roleLabel(r.role)) + '</b> ' +
            '<span style="opacity:.6;">' + BP.esc(r.name) + '</span></span>' +
          '<span style="color:' + col + ';font-weight:800;white-space:nowrap;">' +
            (r.ok ? '\u2713 ' : '\u2715 ') + pct + '%</span>' +
        '</div>' +
        '<div style="height:5px;border-radius:3px;background:var(--border,#ddd);overflow:hidden;margin-top:3px;">' +
          '<div style="height:100%;width:' + Math.min(100, pct) + '%;background:' + col + ';"></div></div>' +
        '<div style="font-size:.68rem;color:var(--text-muted,#888);margin-top:2px;">' +
          BP.esc(r.why) + ' \u00b7 M = ' + BP.n1(r.M) + ' kNm</div>' +
      '</div>';
      // Only offer alternatives for the members you can actually swap.
      if (!r.ok && (r.role === 'post' || r.role === 'frame')) {
        var fix = (Gates.candidates(g, r.role) || []).filter(function (c) { return c.ok; })[0];
        if (fix) {
          h += '<button class="bp-btn" style="font-size:.7rem;padding:4px 10px;margin-bottom:6px;" ' +
            'onclick="BuildPlan.setGate(' + id + ',' + i + ',\'' + r.role +
              '\',\'' + fix.name + '\')">' +
            '\u2192 ' + BP.tt('החלף ל-', 'เปลี่ยนเป็น', 'استبدل بـ') + ' ' + BP.esc(fix.name) +
            ' (' + Math.round(fix.util * 100) + '%)</button>';
        }
      }
    });
    return '<div class="bp-card">' +
      '<div style="font-size:.72rem;font-weight:800;letter-spacing:.04em;color:' +
        (any ? '#c0392b' : 'var(--text-muted,#888)') + ';margin-bottom:4px;">' +
        (any ? '\u26a0 ' : '\ud83d\udcd0 ') +
        BP.tt('בדיקה הנדסית ראשונית', 'ตรวจสอบเบื้องต้น', 'فحص هندسي أولي') + '</div>' +
      h +
      '<div style="font-size:.66rem;color:var(--text-muted,#888);margin-top:6px;line-height:1.5;">' +
        BP.tt('בדיקת מאמצים מותרים לפעולה אחת דומיננטית לכל רכיב. לא מחליפה תכנון קונסטרוקטור, ואינה כוללת ריתוכים, צירים או בדיקת קרקע.',
              'การตรวจสอบเบื้องต้น ไม่ใช่การออกแบบ',
              'فحص أولي فقط، ولا يغني عن تصميم إنشائي.') + '</div>' +
    '</div>';
  }

  var _gatePick = [];
  // Which view each gate is showing, the live viewers, and the camera each
  // one was left at. Keyed by index, and cleared whenever the list changes
  // shape — after a delete, index 2 is a different gate.
  var _gView = {}, _g3d = {}, _g3dCam = {};
  function _gateReset() { _gView = {}; _g3dDestroy(); _g3dCam = {}; }
  function _g3dDestroy() {
    Object.keys(_g3d).forEach(function (k) {
      // getState() reads closure variables, not the DOM, so it is still
      // truthful after paint() has replaced the canvas it was drawing on.
      try { _g3dCam[k] = _g3d[k].getState(); } catch (e) {}
      try { _g3d[k].destroy(); } catch (e) {}
    });
    _g3d = {};
  }

  BP.gateView = function gateView(id, i, mode) {
    _g3dDestroy();
    _gView[i] = mode;
    BP.open(id);
  };
  BP.gate3dView = function gate3dView(i, yaw, pitch) {
    if (_g3d[i]) _g3d[i].setView(yaw, pitch);
  };
  BP.gate3dReset = function gate3dReset(i) {
    if (!_g3d[i]) return;
    _g3d[i].resetView();
    if (_g3dCam[i]) _g3dCam[i].cam = null;
  };
  // Per-gate reinforcement setter, bound once so the onchange strings stay
  // short. Same shape as BP._rebarBind for the structure's own footings.
  BP._gateRebarBind = function _gateRebarBind(id, i) {
    var nm = '_gr_' + id + '_' + i;
    if (!BuildPlan[nm]) {
      BuildPlan[nm] = function (k, v) {
        var p = BP.projById(id);
        if (!p || !p.gates[i]) return;
        var cur = (p.gates[i].rebar && typeof p.gates[i].rebar === 'object')
          ? JSON.parse(JSON.stringify(p.gates[i].rebar)) : {};
        cur[k] = (k === 'show' || k === 'mat') ? !!v
               : (k === 'slabMesh') ? String(v) : (Number(v) || 0);
        p.gates[i].rebar = (typeof Rebar !== 'undefined') ? Rebar.norm(cur) : cur;
        BP.saveP(); BP.open(id);
      };
    }
    return 'BuildPlan.' + nm;
  };

  function mountGates(p) {
    _gatePick.forEach(function (h) { try { h.destroy(); } catch (e) {} });
    _gatePick = [];
    _g3dDestroy();
    if (typeof Gates === 'undefined') return;
    (p.gates || []).forEach(function (g, i) {
      var out = document.getElementById('gSel' + i);

      // ── 3D ──
      // Handed to the same viewer the shed uses, as a prebuilt face list.
      // One viewer at a time by construction: a phone cannot fill four
      // canvases, and nobody orbits two gates at once.
      var host3 = document.getElementById('gView' + i);
      if (host3 && typeof Shed3D !== 'undefined' && Gates.model3d) {
        var model = Gates.model3d(g);
        if (model) {
          var labels = {};
          Gates.partsOf(g).forEach(function (role) {
            var lab = Gates.partLabel(g, role);
            if (lab) labels[role] = { title: lab.name, sub: lab.profile };
          });
          _g3d[i] = Shed3D.mount(host3, model, {
            state: _g3dCam[i] || null,
            labels: labels,
            onSelect: function (role) {
              if (!out) return;
              var lab = role ? Gates.partLabel(g, role) : null;
              out.innerHTML = lab
                ? '<span style="opacity:.75;">' + BP.esc(lab.name) + '</span> ' +
                  '<b style="color:var(--accent,#ff9f43);">' + BP.esc(lab.profile) + '</b>'
                : '';
            }
          });
        }
        return;
      }

      var host = document.getElementById('gDraw' + i);
      if (!host) return;
      var h = Gates.bindPicker(host, g, out);
      if (h) _gatePick.push(h);

      // A legend for the same reason the shed has one: on a phone,
      // hunting for a 2 mm diagonal with a fingertip is not discovery.
      var leg = document.getElementById('gLeg' + i);
      if (!leg) return;
      leg.innerHTML = Gates.partsOf(g).map(function (role) {
        var lab = Gates.partLabel(g, role);
        if (!lab) return '';
        return '<button onclick="BuildPlan.pickGatePart(' + i + ',\'' + role + '\')" ' +
          'style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:9px;' +
          'border:1px solid var(--border,#ccc);background:var(--surface,#fff);color:var(--text,#222);' +
          'font-family:inherit;font-size:.68rem;font-weight:700;cursor:pointer;">' +
          lab.icon + ' ' + BP.esc(lab.name) + '</button>';
      }).join('');
    });
  }

  // Selecting from the legend is the same gesture as tapping the member.
  BP.pickGatePart = function pickGatePart(i, role) {
    var h = _gatePick[i];
    if (h) h.select(role);
  };

  BP.applyModel = function applyModel(id, key) {
    var p = BP.projById(id), src = BP.MODELS[key];
    if (key && String(key).indexOf('my:') === 0) {
      var mine = (BP.P.myModels || []).filter(function (m) { return 'my:' + m.id === key; })[0];
      src = mine ? mine.dims : null;
    }
    if (!p || !src) return;
    Object.keys(src).forEach(function (k) {
      if (k !== 'label') p.dims[k] = src[k];
    });
    p.dims._model = key;
    // A different model has a different set of members, so stale hidden
    // layers would silently blank parts of the new one.
    if (_v3dState) _v3dState.hidden = {};
    BP.saveP();
    BP.open(id);
  };

  BP.view3d = function view3d(yaw, pitch) { if (BP._v3d) BP._v3d.setView(yaw, pitch); };
  BP.resetView = function resetView() {
    if (!BP._v3d) return;
    BP._v3d.resetView();
    if (_v3dState) _v3dState.cam = null;
  };
  // Sun is a view setting, not a property of the building — it moves the
  // shadows so the client can see the shade the structure will actually
  // throw, which for a farm canopy is often the entire point of building it.
  var _sunSave = null;
  BP.sun = function sun(id, k, v) {
    var p = BP.projById(id);
    if (!p) return;
    p.dims[k] = Number(v) || 0;
    if (BP._v3d) BP._v3d.setSun(p.dims.sunAz*Math.PI/180, p.dims.sunEl*Math.PI/180);
    // Persist on a trailing timer instead of per input event — dragging the
    // sun through 180 degrees should be one write, not seventy.
    if (_sunSave) clearTimeout(_sunSave);
    _sunSave = setTimeout(BP.saveP, 600);
  };

  // A slider and a number field on the same value: drag to explore the
  // shape, type when the dimension is already decided.
  // Slider and number field bound to each other without a repaint: the
  // slider writes the number box directly and nudges the 3D model, so
  // dragging stays at frame rate instead of rebuilding the whole sheet.
  function ctl(id, key, label, val, min, max, step) {
    var nid = 'n_' + key, rid = 'r_' + key;
    return '<div><div class="bp-lbl">' + label +
        ' <b id="v_' + key + '" style="color:var(--accent,#ff9f43);">' + val + '</b></div>' +
      '<input class="bp-rng" id="' + rid + '" type="range" min="' + min + '" max="' + max +
        '" step="' + step + '" value="' + val + '" ' +
        'oninput="BuildPlan._live(' + id + ',\'' + key + '\',this.value)" ' +
        'onchange="BuildPlan._commit(' + id + ',\'' + key + '\',this.value)">' +
      '<input class="bp-in" id="' + nid + '" type="number" step="' + step + '" value="' + val + '" ' +
        'style="margin-top:3px;" ' +
        'oninput="BuildPlan._live(' + id + ',\'' + key + '\',this.value)" ' +
        'onchange="BuildPlan._commit(' + id + ',\'' + key + '\',this.value)"></div>';
  }

  // The catalogue's cladding products as <option>s, the current one
  // selected. What is shown is what is billed. A product since removed from
  // the catalogue still shows, flagged, or the box would silently claim the
  // project uses something else.
  //
  // Options only, so each caller keeps its own <select> and its own
  // onchange. The living unit's partition and envelope selects call this by
  // name; when it was folded into cladSelect they were not updated, and the
  // מגורים tab threw a ReferenceError for every project with a unit in it.
  // No "ללא" here: a partition of nothing would bill a row named "none".
  function cladOptions(cur) {
    var o = '', seen = false;
    (BP.C.profiles || []).forEach(function (x) {
      if (x.group !== 'חיפוי') return;
      if (x.name === cur) seen = true;
      o += '<option value="' + BP.esc(x.name) + '"' + (x.name === cur ? ' selected' : '') + '>' +
        BP.esc(BP.dsp(x.name)) + (x.price ? ' \u00b7 ' + BP.money(x.price) : '') + '</option>';
    });
    if (cur && cur !== 'none' && !seen) {
      o += '<option value="' + BP.esc(cur) + '" selected>' + BP.esc(BP.dsp(cur)) + ' \u26a0\ufe0f</option>';
    }
    return o;
  }
  // The design tab's cladding choice: the same list plus "ללא".
  function cladSelect(id, key, cur) {
    return '<select class="bp-in" onchange="BuildPlan._dim(' + id + ',\'' + key + '\',this.value)">' +
      '<option value="none"' + (cur === 'none' ? ' selected' : '') + '>' +
        BP.tt('ללא', 'ไม่มี', 'بدون') + '</option>' +
      cladOptions(cur) + '</select>';
  }

  // One select per member role, grouped by section family, option text
  // = the designation only (kg/m and utilisation sit beside it, so a long
  // option never truncates the name away).
  var FAMILY = { I: 0, RHS: 1, CHS: 2, C: 3, Z: 4, L: 5 };
  function secSel(id, key, cur, fits, emptyLabel) {
    var groups = {}, order = [], seen = !cur && emptyLabel != null;
    (BP.C.profiles || []).forEach(function (x) {
      if (!(x.unit === "מ'" && x.kgPerM > 0) || !fits(x)) return;
      if (!groups[x.group]) { groups[x.group] = []; order.push(x.group); }
      groups[x.group].push(x);
    });
    order.sort(function (a, b) {
      var ga = BP.secGeom(groups[a][0].name) || {}, gb = BP.secGeom(groups[b][0].name) || {};
      return (FAMILY[ga.shape] || 9) - (FAMILY[gb.shape] || 9);
    });
    var o = (emptyLabel != null ? '<option value=""' + (!cur ? ' selected' : '') + '>' + BP.esc(emptyLabel) + '</option>' : '');
    order.forEach(function (gname) {
      var list = groups[gname].slice().sort(function (a, b) { return a.kgPerM - b.kgPerM; });
      o += '<optgroup label="' + BP.esc(BP.dsp(gname)) + '">' + list.map(function (x) {
        if (x.name === cur) seen = true;
        return '<option value="' + BP.esc(x.name) + '"' + (x.name === cur ? ' selected' : '') + '>' +
          BP.esc(BP.dsp(x.name)) + '</option>';
      }).join('') + '</optgroup>';
    });
    if (cur && !seen) o = '<option value="' + BP.esc(cur) + '" selected>' + BP.esc(BP.dsp(cur)) + '</option>' + o;
    return '<select class="bp-in" style="width:100%;" onchange="BuildPlan._dim(' + id + ',\'' + key + '\',this.value)">' + o + '</select>';
  }
  function fitsChord(x) { var g = BP.secGeom(x.name); return !!g && (g.shape === 'RHS' || g.shape === 'CHS' || g.shape === 'I'); }
  function fitsWeb(x) { var g = BP.secGeom(x.name); return !!g && (g.shape === 'RHS' || g.shape === 'CHS' || g.shape === 'L'); }
  BP.secRowsHtml = function (p) { return secRows(p); };
  function secRows(p) {
    var d = p.dims, id = p.id, truss = d.rafterType === 'truss';
    function info(name, role) {
      var pr = BP.profByName(name), kg = pr && pr.kgPerM ? pr.kgPerM + ' kg/m' : '';
      var u = '';
      if (role) {
        var r = BP.checkMember(role, name, d);
        if (r.known) {
          var badge = function (lbl, v, title) {
            var okv = v <= 1;
            return '<span title="' + BP.esc(title) + '" style="margin-inline-start:6px;padding:1px 6px;border-radius:8px;font-weight:800;' +
              'background:' + (okv ? '#e3f2e8' : '#fde8e8') + ';color:' + (okv ? '#1b5e20' : '#b71c1c') + ';">' +
              (okv ? '' : '\u26a0\ufe0f ') + lbl + ' ' + Math.round(v * 100) + '%</span>';
          };
          if (r.uW > 0) {
            // Two checks, two badges: weight and wind uplift. Red on either
            // means the section does not work.
            u = badge('\u2b07', r.uG, BP.tt('כובד', 'น้ำหนัก', 'الوزن')) +
                badge('\u2b06', r.uW, BP.tt('יניקת רוח', 'แรงยกลม', 'رفع الرياح'));
          } else {
            u = badge('', r.util, BP.tt('כובד', 'น้ำหนัก', 'الوزن'));
          }
        }
      }
      return '<span style="white-space:nowrap;font-size:.74rem;color:var(--text-muted,#777);">' + kg + u + '</span>';
    }
    function row(label, key, sel, inf) {
      return '<div style="display:grid;grid-template-columns:minmax(110px,1fr) 2fr auto;gap:8px;align-items:center;' +
        'padding:6px 0;border-bottom:1px solid var(--border,#eee);">' +
        '<div class="bp-lbl" style="margin:0;">' + label + '</div>' + sel + inf + '</div>';
    }
    var h = '';
    h += row(BP.tt('עמודים', 'เสา', 'أعمدة') + (d.colExisting ? ' <span style="opacity:.6;">(' + BP.tt('קיימים', 'เดิม', 'قائمة') + ')</span>' : ''),
      'colProfile', secSel(id, 'colProfile', d.colProfile, function (x) { return BP.fitsRole('column', x); }), info(d.colProfile, 'column'));
    h += row(truss ? BP.tt('סבכה – חגורה עליונה', 'โครงถัก – คอร์ดบน', 'الجملون – الوتر العلوي') : BP.tt('קורות גג', 'คาน', 'روافد'),
      'rafterProfile', secSel(id, 'rafterProfile', d.rafterProfile, truss ? fitsChord : function (x) { return BP.fitsRole('rafter', x); }), info(d.rafterProfile, 'rafter'));
    if (truss) {
      h += row(BP.tt('סבכה – חגורה תחתונה', 'โครงถัก – คอร์ดล่าง', 'الجملون – الوتر السفلي'), 'trussBotProfile',
        secSel(id, 'trussBotProfile', d.trussBotProfile, fitsChord, BP.tt('לא מפורט בכמויות', 'ไม่แยก', 'غير مفصل')), info(d.trussBotProfile || d.rafterProfile, 'trussBot'));
      h += row(BP.tt('סבכה – ניצבים ואלכסונים', 'โครงถัก – ตั้งและทแยง', 'الجملون – قوائم وأقطار'), 'trussWebProfile',
        secSel(id, 'trussWebProfile', d.trussWebProfile, fitsWeb, BP.tt('כמו החגורה התחתונה', 'เหมือนคอร์ดล่าง', 'مثل الوتر السفلي')), info(d.trussWebProfile || d.trussBotProfile || d.rafterProfile, 'trussWeb'));
    }
    if (BP.girderDepth(d) > 0) {
      h += row(BP.tt('קורת אורך – חגורות', 'คานตามยาว – คอร์ด', 'العارضة الطولية – أوتار'), 'girderProfile',
        secSel(id, 'girderProfile', d.girderProfile, fitsChord, BP.tt('כמו קורת הגג', 'เหมือนคาน', 'مثل الرافدة')), info(d.girderProfile || d.rafterProfile));
    }
    if (d.haunch) {
      h += row(BP.tt('חיזוק פינה', 'ฮันช์', 'تقوية الركن'), 'haunchProfile',
        secSel(id, 'haunchProfile', d.haunchProfile, fitsChord, BP.tt('כמו קורת הגג', 'เหมือนคาน', 'مثل الرافدة')), info(d.haunchProfile || d.rafterProfile));
    }
    h += row(BP.tt('מרישים', 'แป', 'مرايش'), 'purlinProfile',
      secSel(id, 'purlinProfile', d.purlinProfile, function (x) { return BP.fitsRole('purlin', x); }), info(d.purlinProfile, 'purlin'));
    if (d.wallMode !== 'open') {
      h += row(BP.tt('מסילות קיר', 'แปผนัง', 'مرايش الجدار'), 'girtProfile',
        secSel(id, 'girtProfile', d.girtProfile, function (x) { return BP.fitsRole('girt', x); }), info(d.girtProfile, 'girt'));
    }
    return h;
  }

  function profSel(id, key, group, cur) {
    // Every catalogue section that makes sense for the role (BP.fitsRole),
    // grouped by family — not only the one catalogue group it used to read,
    // which hid every hollow section from the column and rafter pickers.
    var role = { colProfile: 'column', rafterProfile: 'rafter', purlinProfile: 'purlin', girtProfile: 'girt' }[key];
    var groups = {}, order = [], seen = false;
    (BP.C.profiles || []).forEach(function (x) {
      var fits = role ? BP.fitsRole(role, x) : x.group === group;
      if (!fits) return;
      if (!groups[x.group]) { groups[x.group] = []; order.push(x.group); }
      groups[x.group].push(x);
    });
    var o = order.map(function (gname) {
      return '<optgroup label="' + BP.esc(BP.dsp(gname)) + '">' + groups[gname].map(function (x) {
        if (x.name === cur) seen = true;
        return '<option value="' + BP.esc(x.name) + '"' + (x.name === cur ? ' selected' : '') + '>' +
          BP.esc(BP.dsp(x.name)) + (x.kgPerM ? ' \u00b7 ' + x.kgPerM + ' kg/m' : '') +
          (x.price ? ' \u00b7 ' + BP.money(x.price) : '') + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
    if (cur && !seen) o = '<option value="' + BP.esc(cur) + '" selected>' + BP.esc(BP.dsp(cur)) + '</option>' + o;
    return '<select class="bp-in" onchange="BuildPlan._dim(' + id + ',\'' + key + '\',this.value)">' +
      o + '</select>';
  }

  BP._v3d = null;
  var _v3dState = null;      // camera / layers / sun, carried across remounts
  var _v3dFor = null;        // which project that state belongs to
  var _groundCache = {};

  // ── satellite ground ────────────────────────────────────────────────
  // Composites Esri World Imagery tiles covering the project footprint into
  // one canvas, which shed3d.js then maps onto the ground plane. Tiles are
  // requested with CORS so the canvas stays untainted and snapshot() keeps
  // working; if imagery fails the scene simply keeps its flat ground rather
  // than failing to render.
  var TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

  function lon2x(lon, z) { return (lon + 180) / 360 * Math.pow(2, z); }
  function lat2y(lat, z) {
    var r = lat * Math.PI / 180;
    return (1 - Math.log(Math.tan(r) + 1/Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z);
  }

  function groundImage(p, halfX, halfY) {
    var key = p.id + ':' + Math.round(halfX) + 'x' + Math.round(halfY);
    if (_groundCache[key]) return Promise.resolve(_groundCache[key]);
    if (!p.footprint || p.footprint.length < 3) return Promise.resolve(null);

    var lat = 0, lng = 0;
    p.footprint.forEach(function (pt) { lat += pt.lat; lng += pt.lng; });
    lat /= p.footprint.length; lng /= p.footprint.length;

    // Pick the zoom whose ground resolution puts the required span in a
    // sensible number of tiles — too coarse is blurry, too fine is 60 fetches.
    var mpp = 156543.03392 * Math.cos(lat * Math.PI/180);
    var need = Math.max(halfX, halfY) * 2;
    // 18, matching the map's maxNativeZoom. Requesting z19 here hit the same
    // patchy coverage that blanked the map, and a missing tile left a hole
    // in the satellite ground plane.
    var z = 18;
    while (z > 14 && (mpp / Math.pow(2, z)) * 256 * 3 < need) z--;
    var res = mpp / Math.pow(2, z);

    var cx = lon2x(lng, z), cy = lat2y(lat, z);
    var tilesX = Math.ceil(halfX * 2 / (res * 256)) + 1;
    var tilesY = Math.ceil(halfY * 2 / (res * 256)) + 1;
    tilesX = Math.min(6, Math.max(2, tilesX));
    tilesY = Math.min(6, Math.max(2, tilesY));

    var x0 = Math.floor(cx - tilesX/2), y0 = Math.floor(cy - tilesY/2);
    var cv = document.createElement('canvas');
    cv.width = tilesX * 256; cv.height = tilesY * 256;
    var ctx = cv.getContext('2d');

    var jobs = [];
    for (var i = 0; i < tilesX; i++) {
      for (var j = 0; j < tilesY; j++) {
        (function (i, j) {
          jobs.push(new Promise(function (res2) {
            var img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = function () { ctx.drawImage(img, i*256, j*256); res2(true); };
            img.onerror = function () { res2(false); };
            img.src = TILE_URL.replace('{z}', z).replace('{x}', x0+i).replace('{y}', y0+j);
          }));
        })(i, j);
      }
    }

    return Promise.all(jobs).then(function (r) {
      // A composite that is mostly missing tiles is worse than none: the
      // ground plane would show holes where imagery should be.
      if (r.filter(Boolean).length < r.length * 0.75) return null;
      // Metre extents of the composited canvas, relative to the footprint
      // centroid — this is what pins the imagery to the model 1:1.
      var out = new Image();
      var extent = {
        x0: (x0 - cx) * 256 * res,
        x1: (x0 + tilesX - cx) * 256 * res,
        y0: -((y0 + tilesY - cy) * 256 * res),
        y1: -((y0 - cy) * 256 * res)
      };
      return new Promise(function (done) {
        out.onload = function () {
          _groundCache[key] = { img: out, extent: extent };
          done(_groundCache[key]);
        };
        out.onerror = function () { done(null); };
        out.src = cv.toDataURL('image/jpeg', 0.85);
      });
    }).catch(function () { return null; });
  }

  // The living unit's 3D view stands on the same imagery (livingedit.js).
  BP.groundImage = groundImage;

  // Location still for documents: satellite tiles around the footprint at
  // zoom z, drawn at `scale` (2 = tiles upsampled for a closer crop), with
  // the footprint outlined and, for wide views, a pin. Esri imagery needs
  // its attribution on the image.
  BP.siteImage = function siteImage(p, o) {
    o = o || {};
    if (!p || !p.footprint || p.footprint.length < 3) return Promise.resolve('');
    var W = o.w || 700, H = o.h || 520, z = o.z || 18, sc = o.scale || 1;
    var lat = 0, lng = 0;
    p.footprint.forEach(function (pt) { lat += pt.lat; lng += pt.lng; });
    lat /= p.footprint.length; lng /= p.footprint.length;
    var cx = lon2x(lng, z), cy = lat2y(lat, z), T = 256 * sc;
    var x0 = Math.floor(cx - W / 2 / T), x1 = Math.floor(cx + W / 2 / T);
    var y0 = Math.floor(cy - H / 2 / T), y1 = Math.floor(cy + H / 2 / T);
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');
    ctx.fillStyle = '#d9d4c3'; ctx.fillRect(0, 0, W, H);
    function px(la, lo) { return [(lon2x(lo, z) - cx) * T + W / 2, (lat2y(la, z) - cy) * T + H / 2]; }
    var jobs = [];
    for (var tx = x0; tx <= x1; tx++) for (var ty = y0; ty <= y1; ty++) (function (tx, ty) {
      jobs.push(new Promise(function (res) {
        var img = new Image(); img.crossOrigin = 'anonymous';
        img.onload = function () { ctx.drawImage(img, (tx - cx) * T + W / 2, (ty - cy) * T + H / 2, T, T); res(true); };
        img.onerror = function () { res(false); };
        img.src = TILE_URL.replace('{z}', z).replace('{x}', tx).replace('{y}', ty);
      }));
    })(tx, ty);
    return Promise.all(jobs).then(function (r) {
      if (!r.filter(Boolean).length) return '';
      ctx.beginPath();
      p.footprint.forEach(function (pt, i) { var q = px(pt.lat, pt.lng); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,152,0,.28)'; ctx.fill();
      ctx.lineWidth = Math.max(2, W / 260); ctx.strokeStyle = '#ff9800'; ctx.stroke();
      if (o.pin) {
        var c = px(lat, lng), R = W / 34;
        ctx.beginPath(); ctx.arc(c[0], c[1] - R * 1.6, R, Math.PI * 0.8, Math.PI * 2.2); ctx.lineTo(c[0], c[1]); ctx.closePath();
        ctx.fillStyle = '#e65100'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
        ctx.beginPath(); ctx.arc(c[0], c[1] - R * 1.6, R * 0.38, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
      }
      // scale bar
      var mpp = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, z) / sc;
      var nice = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000], bar = nice[0];
      nice.forEach(function (n) { if (n / mpp <= W * 0.22) bar = n; });
      var bw = bar / mpp, bx = 12, by = H - 14;
      ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(bx - 6, by - 20, bw + 12, 28);
      ctx.fillStyle = '#222'; ctx.fillRect(bx, by - 2, bw, 4);
      ctx.font = 'bold ' + Math.round(W / 50) + 'px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(bar >= 1000 ? (bar / 1000) + ' km' : bar + ' m', bx + bw / 2, by - 7);
      ctx.font = Math.round(W / 64) + 'px sans-serif'; ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(W - 150, H - 16, 150, 16);
      ctx.fillStyle = '#333'; ctx.fillText('Imagery © Esri', W - 6, H - 4);
      try { return cv.toDataURL('image/jpeg', 0.85); } catch (e) { return ''; }
    }).catch(function () { return ''; });
  };

  BP.model3d = function model3d(p) {
    var d = p.dims;
    return {
      span: d.span, length: d.length, eaves: d.eaves, bay: d.bay, pitch: d.pitch,
      roofType: d.roofType, wallMode: d.wallMode,
      roofClad: d.roofClad, wallClad: d.wallClad, roofShow: d.roofShow === true,
      purlinSp: d.purlinSp, girtSp: d.girtSp, slabTh: d.slabTh,
      footings: d.footings, footW: d.footW, footD: d.footD,
      fence: d.fence, fenceH: d.fenceH, fenceOff: d.fenceOff,
      rafterType: d.rafterType, trussDepth: d.trussDepth,
      haunch: d.haunch, taper: d.taper, bracing: d.bracing,
      colLines: d.colLines, braceType: d.braceType,
      colEvery: d.colEvery, colH: d.colH, colExisting: d.colExisting,
      girderD: BP.girderDepth(d),
      // Real member proportions (metres) from the section designations, so
      // changing a profile visibly changes the model.
      sec: (function () {
        function g(n) { var x = BP.secGeom(n); return x ? { shape: x.shape, h: x.h / 1000, b: x.b / 1000 } : null; }
        return { col: g(d.colProfile), raf: g(d.rafterProfile), pur: g(d.purlinProfile),
                 bot: g(d.trussBotProfile || d.rafterProfile), web: g(d.trussWebProfile || d.trussBotProfile),
                 gir: g(d.girderProfile || d.rafterProfile), knee: g(d.haunchProfile || d.rafterProfile) };
      })(),
      slab: p.hasSlab !== false,
      free: (p.free || []).map(function (f) { return JSON.parse(JSON.stringify(f)); }),
      skylights: d.skylights, door: d.door, doorW: d.doorW, doorH: d.doorH,
      leanTo: d.leanTo, mezz: d.mezz, mezzH: d.mezzH,
      gutter: d.gutter, shadows: d.shadows, dims: d.dims, callouts: d.callouts,
      scaleRef: d.scaleRef, scaleH: d.scaleH,
      context: true
    };
  };

  // A still of the 3D model for print: rendered off-screen at a fixed size
  // and camera, so the printed plan shows where every member sits — which
  // a section and a plan alone do not make obvious (trusses on girders,
  // girders on poles). sel highlights one member group with its callout.
  BP.snap3d = function snap3d(p, o) {
    o = o || {};
    if (typeof Shed3D === 'undefined' || !p || p.hasStruct === false || p.type === 'slab') return '';
    // o.fit: render larger, then crop to the structure's own outline at the
    // asked proportions, so the building fills the still whatever the box
    // it is printed in. Without it the still is the camera's view as is.
    var W = o.w || 1400, H = o.h || 820, over = o.fit ? 1.4 : 1;
    var host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + Math.round(W * over) + 'px;height:' + Math.round(H * over) + 'px;';
    document.body.appendChild(host);
    var url = '';
    try {
      var m = BP.model3d(p);
      // A free element added and never set up (no name, profile or material)
      // carries no information - in a document it reads as junk on the site.
      m.free = (m.free || []).filter(function (f) {
        return f.name || f.profile || (f.material && f.material !== 'none');
      });
      m.shadows = false; m.scaleRef = 'none'; m.lod = false;
      m.dims = false; m.callouts = false;
      // Footings of poles that are already standing are not part of the
      // job, and drawn see-through over the ground they read as boxes on site.
      if (p.dims && p.dims.colExisting) m.footings = false;
      var v = Shed3D.mount(host, m, {
        state: { cam: o.cam || { yaw: -0.68, pitch: 0.42, zoom: 1, px: 0, py: 0 }, sel: o.sel || null, hidden: o.hidden || {} },
        style: 'drawing',          // same visual language as the 2D sheets
        labels: {}
      });
      if (o.sel) v.select(o.sel);
      v.update(m);
      var b = o.fit && v.bounds ? v.bounds() : null, src = v.canvas ? v.canvas() : null;
      if (b && src && b.x1 > b.x0 && b.y1 > b.y0) {
        var bw = b.x1 - b.x0, bh = b.y1 - b.y0, mg = 0.06 * Math.max(bw, bh);
        var cw = bw + 2 * mg, ch = bh + 2 * mg;
        if (cw / ch < W / H) cw = ch * W / H; else ch = cw * H / W;
        var sx = (b.x0 + b.x1) / 2 - cw / 2, sy = (b.y0 + b.y1) / 2 - ch / 2, k = W / cw;
        var out = document.createElement('canvas'); out.width = W; out.height = H;
        var c2 = out.getContext('2d');
        c2.fillStyle = '#f4f6f4'; c2.fillRect(0, 0, W, H);      // the drawing style's paper
        var ix0 = Math.max(0, sx), iy0 = Math.max(0, sy), ix1 = Math.min(src.width, sx + cw), iy1 = Math.min(src.height, sy + ch);
        c2.drawImage(src, ix0, iy0, ix1 - ix0, iy1 - iy0, (ix0 - sx) * k, (iy0 - sy) * k, (ix1 - ix0) * k, (iy1 - iy0) * k);
        url = out.toDataURL('image/png');
      } else url = v.snapshot();
      v.destroy();
    } catch (e) { console.warn('snap3d', e); }
    host.remove();
    return url;
  };

  // ── illustrations to the quote ──
  // The 3D view as the person framed it - camera, selection, hidden layers -
  // drawn clean in the documents' style, and sent to the linked maintenance
  // job as a photo of kind 'illustration'. The quote puts the first such
  // illustration in its main picture.
  function jpegBlob(url) {
    return new Promise(function (res, rej) {
      var im = new Image();
      im.onload = function () {
        var c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
        var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0);
        c.toBlob(function (b) { b ? res(b) : rej(new Error('encode')); }, 'image/jpeg', 0.9);
      };
      im.onerror = function () { rej(new Error('decode')); };
      im.src = url;
    });
  }
  function quoteTarget(id) {
    var p = BP.projById(id);
    if (!p) return null;
    if (!p.maintId || typeof Maintenance === 'undefined' || !Maintenance.addPhotoBlob) {
      BP.toast('\u26a0\ufe0f ' + BP.tt('הפרויקט לא מקושר לפרויקט תחזוקה', 'ยังไม่เชื่อมกับงานซ่อมบำรุง', 'المشروع غير مرتبط بمشروع صيانة'));
      return null;
    }
    return p;
  }
  BP.viewToQuote = function viewToQuote(id) {
    var p = quoteTarget(id); if (!p) return;
    var st = BP._v3d && BP._v3d.getState ? BP._v3d.getState() : null;
    var el = document.getElementById('bp3d'), r = el ? el.getBoundingClientRect() : { width: 1200, height: 700 };
    var k = 1600 / Math.max(1, r.width);
    var url = BP.snap3d(p, { w: Math.round(r.width * k), h: Math.round(r.height * k),
                             cam: st ? st.cam : null, sel: st ? st.sel : null, hidden: st ? st.hidden : null });
    if (!url) { BP.toast('\u274c ' + BP.tt('לא ניתן לצלם את המבט', 'จับภาพไม่ได้', 'تعذّر التقاط المنظر')); return; }
    BP.toast('\u23f3 ' + BP.tt('מעלה להצעת המחיר…', 'กำลังอัปโหลด…', 'جارٍ الرفع…'));
    var cap = BP.tt('הדמיה תלת־ממדית', 'ภาพ 3 มิติ', 'تصوّر ثلاثي الأبعاد') +
      (st && st.sel ? ' \u00b7 ' + memberLabel(st.sel).replace('\ud83d\udc46 ', '') : '');
    jpegBlob(url).then(function (blob) {
      return Maintenance.addPhotoBlob(p.maintId, blob, { caption: cap, kind: 'illustration' });
    }).then(function () {
      BP.toast('\u2705 ' + BP.tt('המבט נוסף להצעת המחיר', 'เพิ่มในใบเสนอราคาแล้ว', 'أُضيف المنظر إلى عرض السعر') + (p.maintName ? ' \u00b7 ' + p.maintName : ''));
    }, function (e) { console.error('[viewToQuote]', e); BP.toast('\u274c ' + BP.tt('ההעלאה נכשלה', 'อัปโหลดไม่สำเร็จ', 'فشل الرفع')); });
  };
  BP.fileToQuote = function fileToQuote(id) {
    var p = quoteTarget(id); if (!p) return;
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
    inp.onchange = function () {
      var files = Array.prototype.slice.call(inp.files || [], 0, 10), done = 0, i = 0;
      if (!files.length) return;
      BP.toast('\u23f3 ' + BP.tt('מעלה', 'กำลังอัปโหลด', 'جارٍ الرفع') + ' ' + files.length + '…');
      (function next() {
        if (i >= files.length) {
          BP.toast(done ? '\u2705 ' + done + ' ' + BP.tt('איורים נוספו להצעת המחיר', 'ภาพถูกเพิ่ม', 'رسوم أُضيفت') + (p.maintName ? ' \u00b7 ' + p.maintName : '')
                        : '\u274c ' + BP.tt('ההעלאה נכשלה', 'อัปโหลดไม่สำเร็จ', 'فشل الرفع'));
          return;
        }
        Maintenance.addPhotoBlob(p.maintId, files[i++], { caption: '', kind: 'illustration' })
          .then(function () { done++; }, function (e) { console.error('[fileToQuote]', e); }).then(next);
      })();
    };
    inp.click();
  };

  // Mounted after paint(), because the canvas has no size until it is in the
  // document. Rebuilt rather than reused across repaints — the host node is
  // replaced by every innerHTML swap, so a retained instance would be
  // pointing at a detached canvas.
  // ── free elements ────────────────────────────────────────────────
  // Boxes and members you place yourself. Numbers here, dragging in the
  // viewer (select it, then drag) — both write the same x/y.
  function freeCard(p) {
    return '<div class="bp-card" id="bpFreeCard"><div class="bp-lbl" style="margin-bottom:4px;">\ud83e\uddf1 ' +
      BP.tt('אלמנטים חופשיים', 'ชิ้นส่วนอิสระ', 'عناصر حرة') + '</div>' +
      '<div style="font-size:.72rem;color:var(--text-muted,#888);margin-bottom:6px;">' +
        BP.tt('קיר, קורה, משטח, חדר — מציבים לפי מידות, ואפשר לגרור במודל אחרי בחירה. חומר = לכתב הכמויות.', 'วางตามขนาด ลากในโมเดลได้', 'يوضع بالأبعاد ويمكن سحبه في النموذج') + '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;">' +
        '<button class="bp-btn ghost" style="padding:5px 9px;font-size:.74rem;" onclick="BuildPlan.freeAdd(' + p.id + ',\'box\')">\u2795 ' + freeKindLabel('box') + '</button>' +
        '<button class="bp-btn ghost" style="padding:5px 9px;font-size:.74rem;" onclick="BuildPlan.freeAdd(' + p.id + ',\'member\')">\u2795 ' + freeKindLabel('member') + '</button>' +
      '</div>' +
      '<div id="bpFree">' + freeCardBody(p) + '</div></div>';
  }
  function fnum(id, i, k, v, step) {
    return '<input class="bp-in" type="number" step="' + step + '" value="' + v + '" style="padding:3px 5px;font-size:.74rem;" ' +
      'onchange="BuildPlan.freeSet(' + id + ',' + i + ',\'' + k + '\',this.value)">';
  }
  function freeCardBody(p) {
    var id = p.id, list = p.free || [];
    if (!list.length) return '';
    return list.map(function (f, i) {
      var lab = function (t) { return '<span style="font-size:.66rem;color:var(--text-muted,#888);">' + t + '</span>'; };
      var isM = f.kind === 'member';
      return '<div style="padding:6px 0;border-top:1px solid rgba(255,255,255,.07);">' +
        '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:4px;">' +
          '<button class="bp-btn ghost" style="padding:3px 8px;font-size:.72rem;" onclick="BuildPlan.freeSel(' + id + ',' + i + ')">\ud83d\udc46</button>' +
          '<input class="bp-in" style="flex:1;min-width:110px;padding:3px 6px;font-size:.76rem;" value="' + BP.esc(f.name) + '" placeholder="' +
            BP.esc(freeKindLabel(f.kind)) + '" onchange="BuildPlan.freeSet(' + id + ',' + i + ',\'name\',this.value)">' +
          (isM
            ? '<select class="bp-in" style="max-width:150px;padding:3px 6px;font-size:.74rem;" onchange="BuildPlan.freeSet(' + id + ',' + i + ',\'profile\',this.value)">' +
                '<option value="">' + BP.tt('ללא פרופיל', 'ไม่มีโปรไฟล์', 'بدون مقطع') + '</option>' +
                (BP.C.profiles || []).filter(function (x) { return x.unit === "מ'" && x.kgPerM > 0; }).map(function (x) {
                  return '<option value="' + BP.esc(x.name) + '"' + (x.name === f.profile ? ' selected' : '') + '>' + BP.esc(BP.dsp(x.name)) + '</option>';
                }).join('') + '</select>'
            : '<select class="bp-in" style="max-width:150px;padding:3px 6px;font-size:.74rem;" onchange="BuildPlan.freeSet(' + id + ',' + i + ',\'material\',this.value)">' +
                '<option value="none"' + (f.material === 'none' ? ' selected' : '') + '>' + BP.tt('ללא חומר (ציור בלבד)', 'ไม่คิดวัสดุ', 'بدون مادة') + '</option>' +
                '<option value="concrete"' + (f.material === 'concrete' ? ' selected' : '') + '>' + BP.tt('בטון ב-30 (מ"ק)', 'คอนกรีต', 'خرسانة') + '</option>' +
                '<option value="block"' + (f.material === 'block' ? ' selected' : '') + '>' + BP.tt('קיר בלוקים (מ"ר)', 'ผนังบล็อก', 'جدار بلوك') + '</option></select>') +
          '<button class="bp-btn ghost" style="padding:3px 8px;font-size:.72rem;" onclick="BuildPlan.freeDup(' + id + ',' + i + ')">\u29c9</button>' +
          '<button class="bp-btn warn" style="padding:3px 8px;font-size:.72rem;" onclick="BuildPlan.freeDel(' + id + ',' + i + ')">\u2715</button>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(4,minmax(60px,1fr));gap:4px;" dir="ltr">' +
          '<div>' + lab('x') + fnum(id, i, 'x', f.x, 0.05) + '</div>' +
          '<div>' + lab('y') + fnum(id, i, 'y', f.y, 0.05) + '</div>' +
          '<div>' + lab('z') + fnum(id, i, 'z', f.z, 0.05) + '</div>' +
          '<div>' + lab('rot\u00b0') + fnum(id, i, 'rot', f.rot, 5) + '</div>' +
          '<div>' + lab(isM ? 'L' : 'L') + fnum(id, i, 'l', f.l, 0.05) + '</div>' +
          '<div>' + lab('W') + fnum(id, i, 'w', f.w, 0.05) + '</div>' +
          '<div>' + lab('H') + fnum(id, i, 'h', f.h, 0.05) + '</div>' +
          (isM ? '<div>' + lab('tilt\u00b0') + fnum(id, i, 'tilt', f.tilt, 1) + '</div>' : '<div></div>') +
        '</div></div>';
    }).join('');
  }
  var FREE_TEXT = { name: 1, profile: 1, material: 1, color: 1 };
  function freeRefresh(p, repaintList) {
    BP.saveP();
    if (BP._v3d) { BP._v3d.update(BP.model3d(p)); }
    var el = document.getElementById('bpRead'); if (el) BP.refreshReadouts(p);
    if (repaintList) { var card = document.getElementById('bpFree'); if (card) card.innerHTML = freeCardBody(p); }
  }
  BP.freeAdd = function freeAdd(id, kind) {
    var p = BP.projById(id); if (!p) return;
    if (!p.free) p.free = [];
    // dropped just outside the slab on the near side, so it is visible
    // and not inside a wall
    p.free.push(BP.normFree({ kind: kind, x: 0, y: -(p.dims.span / 2) - 1.5, z: 0 }));
    freeRefresh(p, true);
    if (BP._v3d) BP._v3d.select('free:' + p.free[p.free.length - 1].id);
  };
  BP.freeSet = function freeSet(id, i, k, v) {
    var p = BP.projById(id); if (!p || !p.free || !p.free[i]) return;
    p.free[i][k] = FREE_TEXT[k] ? String(v) : (Number(v) || 0);
    p.free[i] = BP.normFree(p.free[i]);
    freeRefresh(p, k === 'profile' || k === 'material');
  };
  BP.freeDel = function freeDel(id, i) {
    var p = BP.projById(id); if (!p || !p.free || !p.free[i]) return;
    p.free.splice(i, 1);
    freeRefresh(p, true);
  };
  BP.freeDup = function freeDup(id, i) {
    var p = BP.projById(id); if (!p || !p.free || !p.free[i]) return;
    var c = BP.normFree(JSON.parse(JSON.stringify(p.free[i])));
    c.id = BP.uid(); c.x += 1;
    p.free.splice(i + 1, 0, c);
    freeRefresh(p, true);
  };
  BP.freeSel = function freeSel(id, i) {
    var p = BP.projById(id); if (!p || !p.free || !p.free[i] || !BP._v3d) return;
    BP.tool3d('orbit');
    BP._v3d.select('free:' + p.free[i].id);
    var el = document.getElementById('bpSel'); if (el) el.textContent = memberLabel('free:' + p.free[i].id);
  };

  var _tool = 'orbit';
  function toolBtn(t, label) {
    return '<button class="bp-btn ' + (_tool === t ? 'on' : 'ghost') + '" style="padding:6px 10px;font-size:.74rem;" ' +
      'onclick="BuildPlan.tool3d(\'' + t + '\')">' + label + '</button>';
  }
  function marksList(p) {
    var mk = p.marks || { measures: [], pins: [] };
    if (!mk.measures.length && !mk.pins.length) return '';
    var rows = mk.measures.map(function (m, i) {
      var d = Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y, m.b.z - m.a.z);
      return '<div class="bp-read"><span>\ud83d\udccf ' + (i + 1) + ' \u00b7 ' +
        '<input class="bp-in" style="display:inline-block;width:150px;padding:2px 6px;font-size:.74rem;" value="' + BP.esc(m.text) +
        '" placeholder="' + BP.esc(BP.tt('הערה', 'หมายเหตุ', 'ملاحظة')) + '" onchange="BuildPlan.markText(' + p.id + ',\'measure\',' + i + ',this.value)"></span>' +
        '<b>' + d.toFixed(2) + ' m <button class="bp-btn warn" style="padding:1px 6px;font-size:.68rem;" onclick="BuildPlan.markDel(' + p.id + ',\'measure\',' + i + ')">\u2715</button></b></div>';
    }).join('') + mk.pins.map(function (m, i) {
      return '<div class="bp-read"><span>\ud83d\udccd ' + (i + 1) + ' \u00b7 ' +
        '<input class="bp-in" style="display:inline-block;width:150px;padding:2px 6px;font-size:.74rem;" value="' + BP.esc(m.text) +
        '" placeholder="' + BP.esc(BP.tt('מה כאן?', 'อะไรตรงนี้?', 'ما هنا؟')) + '" onchange="BuildPlan.markText(' + p.id + ',\'pin\',' + i + ',this.value)"></span>' +
        '<b dir="ltr">' + m.p.x.toFixed(1) + ', ' + m.p.y.toFixed(1) + ', ' + m.p.z.toFixed(1) +
        ' <button class="bp-btn warn" style="padding:1px 6px;font-size:.68rem;" onclick="BuildPlan.markDel(' + p.id + ',\'pin\',' + i + ')">\u2715</button></b></div>';
    }).join('');
    return '<div style="margin-top:6px;">' + rows + '</div>';
  }
  function marksFor(p) {
    var mk = p.marks || { measures: [], pins: [] };
    return {
      measures: mk.measures.map(function (m) { return { a: [m.a.x, m.a.y, m.a.z], b: [m.b.x, m.b.y, m.b.z], text: m.text }; }),
      pins: mk.pins.map(function (m) { return { p: [m.p.x, m.p.y, m.p.z], text: m.text }; })
    };
  }
  // Which axis the tape is held along. 'free' is the straight line between
  // two points; the rest drop the second point onto that axis, so a reading
  // is a span, a bay or a height rather than a diagonal that is none of them.
  var _axis = 'free';
  function axisBtn(a, label) {
    return '<button class="bp-btn ' + (_axis === a ? 'on' : 'ghost') + '" ' +
      'style="padding:5px 9px;font-size:.72rem;" onclick="BuildPlan.axis3d(\'' + a + '\')">' + label + '</button>';
  }
  BP.axisBar = function axisBar() {
    return '<span id="bpAxis" style="display:inline-flex;gap:4px;margin-inline-start:8px;' +
      (_tool === 'measure' ? '' : 'display:none;') + '">' +
      axisBtn('free', BP.tt('חופשי', 'อิสระ', 'حر')) +
      axisBtn('x', BP.tt('אורך', 'ยาว', 'طول')) +
      axisBtn('y', BP.tt('רוחב', 'กว้าง', 'عرض')) +
      axisBtn('z', BP.tt('גובה', 'สูง', 'ارتفاع')) + '</span>';
  };
  BP.axis3d = function axis3d(a) {
    _axis = a;
    if (BP._v3d && BP._v3d.setAxis) BP._v3d.setAxis(a);
    var bar = document.getElementById('bpAxis');
    if (bar) {
      bar.querySelectorAll('button').forEach(function (b, i) {
        b.className = 'bp-btn ' + (['free', 'x', 'y', 'z'][i] === a ? 'on' : 'ghost');
      });
    }
  };
  // Ready-made model, or built from drawings. Switching only changes which
  // of the two the module shows and prices; neither is deleted, so a project
  // can be switched back without losing anything.
  BP.srcPick = function srcPick(p) {
    function b(v, label, hint) {
      return '<button class="bp-btn ' + (p.source === v ? 'on' : 'ghost') + '" ' +
        'style="padding:5px 10px;font-size:.74rem;" title="' + BP.esc(hint) + '" ' +
        'onclick="BuildPlan.setSource(' + p.id + ',\'' + v + '\')">' + label + '</button>';
    }
    return '<div class="bp-row" style="gap:6px;align-items:center;margin-top:6px;">' +
      '<span style="font-size:.72rem;opacity:.75;">' + BP.tt('סוג הפרויקט', 'ประเภท', 'نوع المشروع') + '</span>' +
      b('preset', '\ud83c\udfd7 ' + BP.tt('מודל מוכן', 'โมเดลสำเร็จ', 'نموذج جاهز'),
        BP.tt('סככה פרמטרית — מוגדרת בעזרת מחוונים', '', '')) +
      b('plan', '\ud83d\udcd0 ' + BP.tt('לפי תוכניות', 'ตามแบบ', 'حسب المخططات'),
        BP.tt('השלד נקרא מתוכנית הקונסטרוקטור', '', '')) + '</div>';
  };
  BP.setSource = function setSource(id, v) {
    var p = BP.projById(id); if (!p) return;
    p.source = (v === 'plan') ? 'plan' : 'preset';
    if (p.source === 'plan' && String(BP._tab).indexOf('m:') !== 0) BP._tab = 'plan';
    BP.saveP();
    BP.open(id);
  };
  BP.tool3d = function tool3d(t) {
    _tool = t;
    if (BP._v3d) BP._v3d.setTool(t);
    var bar = document.getElementById('bpTools');
    if (bar) {
      bar.querySelectorAll('button').forEach(function (b, i) {
        b.className = 'bp-btn ' + (['orbit', 'measure', 'pin'][i] === t ? 'on' : 'ghost');
      });
    }
    // The axis choice only means anything with the tape in hand.
    var ax = document.getElementById('bpAxis');
    if (ax) ax.style.display = (t === 'measure') ? 'inline-flex' : 'none';
  };
  BP.markText = function markText(id, kind, i, v) {
    var p = BP.projById(id); if (!p || !p.marks) return;
    var list = kind === 'pin' ? p.marks.pins : p.marks.measures;
    if (!list[i]) return;
    list[i].text = String(v || '');
    BP.saveP();
    if (BP._v3d) BP._v3d.setMarks(marksFor(p));
  };
  BP.markDel = function markDel(id, kind, i) {
    var p = BP.projById(id); if (!p || !p.marks) return;
    var list = kind === 'pin' ? p.marks.pins : p.marks.measures;
    if (!list[i]) return;
    list.splice(i, 1);
    BP.saveP();
    if (BP._v3d) { try { _v3dState = BP._v3d.getState(); } catch (e) {} }
    BP.open(id);
  };
  function mount3d(p) {
    var host = document.getElementById('bp3d');
    if (!host || typeof Shed3D === 'undefined') return;
    if (_v3dState) _v3dState.marks = marksFor(p);
    BP._v3d = Shed3D.mount(host, BP.model3d(p), {
      measureLabels: {
        x: BP.tt('אורך', 'ยาว', 'طول'), y: BP.tt('רוחב', 'กว้าง', 'عرض'), z: BP.tt('גובה', 'สูง', 'ارتفاع'),
        corner: BP.tt('פינה', 'มุม', 'زاوية'), midpoint: BP.tt('אמצע', 'กลาง', 'منتصف'),
        edge: BP.tt('קו', 'เส้น', 'خط'), ground: BP.tt('קרקע', 'พื้น', 'أرض')
      },
      state: _v3dState || { marks: marksFor(p) },
      labels: calloutLabels(p),
      describe: function (part, group) { try { return partTip(p, part, group); } catch (e) { return ''; } },
      onSelect: function (g) {
        var el = document.getElementById('bpSel');
        if (el) el.textContent = g ? memberLabel(g) : '';
        // Tapping the member in the model is the same gesture as tapping it
        // in the legend — both should offer the swap.
        if (g) BP.swapPanel(g); else BP.closeSwap();
      },
      onPoint: function (ev) {
        if (!p.marks) p.marks = { measures: [], pins: [] };
        if (ev.kind === 'measure') {
          p.marks.measures.push({ a: { x: ev.a[0], y: ev.a[1], z: ev.a[2] }, b: { x: ev.b[0], y: ev.b[1], z: ev.b[2] }, text: '' });
        } else {
          var t = prompt(BP.tt('מה לסמן כאן?', 'ปักหมุดอะไร?', 'ماذا تعلّم هنا؟'), '') || '';
          p.marks.pins.push({ p: { x: ev.p[0], y: ev.p[1], z: ev.p[2] }, text: t });
        }
        BP.saveP();
        try { _v3dState = BP._v3d.getState(); } catch (e) {}
        BP.open(p.id);
      },
      onMove: function (fid, x, y) {
        (p.free || []).forEach(function (f) { if (String(f.id) === String(fid)) { f.x = x; f.y = y; } });
        BP.saveP();
        var card = document.getElementById('bpFree');
        if (card) card.innerHTML = freeCardBody(p);
      },
      onMark: function (ref) {
        var m2 = /^(measure|pin):(\d+)$/.exec(ref);
        if (!m2) return;
        if (!confirm(BP.tt('למחוק את הסימון?', 'ลบเครื่องหมาย?', 'حذف العلامة؟'))) return;
        BP.markDel(p.id, m2[1], Number(m2[2]));
      }
    });
    BP._v3d.setTool(_tool);
    if (BP._v3d.setAxis) BP._v3d.setAxis(_axis);
    _v3dFor = p.id;
    if (!_v3dState) BP._v3d.setSun(p.dims.sunAz*Math.PI/180, p.dims.sunEl*Math.PI/180);

    var lay = document.getElementById('bpLayers');
    if (lay) lay.innerHTML = layersPanel(p);
    BP.legendPanel(p);

    if (p.dims.mapGround !== false && p.footprint && p.footprint.length >= 3) {
      var pad = Math.max(p.dims.span, p.dims.length) * 0.9;
      groundImage(p, p.dims.length/2 + pad, p.dims.span/2 + pad).then(function (g) {
        if (g && BP._v3d) BP._v3d.setGround(g.img, g.extent);
      });
    }
  }

  // Hover tooltip: which member this is, which profile, its weight and
  // the first-pass check — the same numbers as the profiles panel.
  function partTip(p, part, group) {
    var d = p.dims, name = '', role = '', title = '';
    var T = {
      column:      [BP.tt('עמוד', 'เสา', 'عمود'), d.colProfile, 'column'],
      knee:        [BP.tt('תמיכת פינה', 'ค้ำมุม', 'دعامة ركن'), d.haunchProfile || d.rafterProfile, ''],
      trussTop:    [BP.tt('סבכה – חגורה עליונה', 'โครงถัก – คอร์ดบน', 'الجملون – الوتر العلوي'), d.rafterProfile, 'rafter'],
      trussBot:    [BP.tt('סבכה – חגורה תחתונה', 'โครงถัก – คอร์ดล่าง', 'الجملون – الوتر السفلي'), d.trussBotProfile || d.rafterProfile, 'trussBot'],
      trussWeb:    [BP.tt('סבכה – ניצב/אלכסון', 'โครงถัก – ตั้ง/ทแยง', 'الجملون – قائم/قطر'), d.trussWebProfile || d.trussBotProfile || d.rafterProfile, 'trussWeb'],
      rafter:      [BP.tt('קורת גג', 'คาน', 'رافدة'), d.rafterProfile, 'rafter'],
      girderChord: [BP.tt('קורת אורך – חגורה', 'คานตามยาว – คอร์ด', 'العارضة الطولية – وتر'), d.girderProfile || d.rafterProfile, ''],
      girderWeb:   [BP.tt('קורת אורך – ניצב/אלכסון', 'คานตามยาว – ตั้ง/ทแยง', 'العارضة الطولية – قائم/قطر'), d.trussWebProfile || d.girderProfile || d.rafterProfile, ''],
      purlin:      [BP.tt('מריש', 'แป', 'مرياش'), d.purlinProfile, 'purlin']
    };
    if (T[part]) { title = T[part][0]; name = T[part][1]; role = T[part][2]; }
    else if (/^free:/.test(String(group))) {
      var fid = String(group).slice(5);
      (p.free || []).forEach(function (f) { if (String(f.id) === fid) { name = f.profile || ''; } });
      title = memberLabel(group).replace('\ud83d\udc46 ', '');
    } else {
      var cl = calloutLabels(p)[group];
      if (!cl) return '';
      return '<b>' + BP.esc(String(cl.title).replace('\ud83d\udc46 ', '')) + '</b>' +
        (cl.sub ? '<div style="opacity:.85;">' + BP.esc(cl.sub) + '</div>' : '');
    }
    var h = '<div style="opacity:.75;font-size:11px;">' + BP.esc(title) + '</div>' +
      '<div style="font-weight:800;font-size:13px;direction:ltr;text-align:right;">' + BP.esc(name ? BP.dsp(name) : '\u2014') + '</div>';
    var pr = name ? BP.profByName(name) : null;
    if (pr && pr.kgPerM) h += '<div style="opacity:.8;"><span dir="ltr">' + pr.kgPerM + ' kg/m</span></div>';
    if (role && name) {
      var r = BP.checkMember(role, name, d);
      if (r.known) {
        var b = function (lbl, v) {
          var ok = v <= 1;
          return '<span style="display:inline-block;margin-top:3px;margin-inline-end:6px;padding:0 6px;border-radius:7px;font-weight:800;' +
            'background:' + (ok ? '#2e7d32' : '#c62828') + ';">' + (ok ? '' : '\u26a0\ufe0f ') + lbl + ' ' + Math.round(v * 100) + '%</span>';
        };
        h += '<div>' + (r.uW > 0
          ? b('\u2b07 ' + BP.tt('כובד', 'น้ำหนัก', 'الوزن'), r.uG) + b('\u2b06 ' + BP.tt('רוח', 'ลม', 'رياح'), r.uW)
          : b(BP.tt('ניצול', 'ใช้', 'استغلال'), r.util)) + '</div>';
      }
    }
    return h;
  }

  // Callout text comes from the takeoff, so a chip says the section AND how
  // much of it the job needs — the two questions anyone pointing at a member
  // in a drawing is actually asking.
  function calloutLabels(p) {
    var d = p.dims, g = BP.geom(d), rows = BP.takeoff(p), out = {};
    function qty(name) {
      var t = 0, u = '';
      rows.forEach(function (r) { if (r.name === name) { t += r.qty; u = r.unit; } });
      return t ? BP.n1(t) + ' ' + u : '';
    }
    (p.free || []).forEach(function (f) {
      out['free:' + f.id] = { title: memberLabel('free:' + f.id),
        sub: (f.kind === 'member' ? (f.profile ? f.profile + ' \u00b7 ' : '') + BP.n1(f.l) + ' m'
                                  : BP.n1(f.l) + ' \u00d7 ' + BP.n1(f.w) + ' \u00d7 ' + BP.n1(f.h) + ' m') };
    });
    var sep = ' \u00b7 ';
    out.column = { title: memberLabel('column'),
      sub: BP.dsp(d.colProfile) + sep + g.cols + ' ' + BP.tt('יח\'', 'ต้น', 'قطع') +
        (d.colExisting ? sep + BP.tt('קיימים', 'เดิม', 'قائمة') : '') };
    out.rafter = { title: memberLabel('rafter'),
      sub: (d.rafterType === 'truss'
        ? g.frames + ' ' + BP.tt('סבכות', 'โครงถัก', 'جملونات') + sep + BP.tt('עומק', 'ลึก', 'عمق') + ' ' + BP.n1(d.trussDepth) + ' m' + sep + BP.dsp(d.rafterProfile)
        : g.frames * g.slopes + ' ' + BP.tt('קורות', 'คาน', 'روافد') + sep + BP.dsp(d.rafterProfile)) };
    if (BP.girderDepth(d) > 0) {
      out.girder = { title: memberLabel('girder'),
        sub: BP.dsp(d.girderProfile || d.rafterProfile) + sep + BP.tt('עומק', 'ลึก', 'عمق') + ' ' + BP.n1(BP.girderDepth(d)) + ' m' };
    }
    out.purlin = { title: memberLabel('purlin'), sub: BP.dsp(d.purlinProfile) + sep + qty(d.purlinProfile) };
    if (d.wallMode !== 'open') {
      out.girt = { title: memberLabel('girt'), sub: d.girtProfile + '  ' + qty(d.girtProfile) };
      out.wall = { title: memberLabel('wall'), sub: BP.dsp(d.wallClad) + '  ' + qty(d.wallClad) };
    }
    if (d.roofClad !== 'none') {
      out.roof = { title: memberLabel('roof'), sub: BP.dsp(d.roofClad) + '  ' + qty(d.roofClad) };
    }
    if (d.skylights > 0) out.skylight = { title: memberLabel('skylight'), sub: qty('לוח סקיילייט') };
    if (d.gutter) out.gutter = { title: memberLabel('gutter'), sub: qty('מרזב') };
    if (d.haunch) out.haunch = { title: memberLabel('haunch'), sub: BP.dsp(d.haunchProfile || d.rafterProfile) };
    if (d.bracing) out.brace = { title: memberLabel('brace'), sub: '' };
    if (d.footings) {
      out.footing = { title: memberLabel('footing'),
        sub: g.cols + ' \u00d7 ' + BP.n1(d.footW) + '\u00d7' + BP.n1(d.footW) + '\u00d7' + BP.n1(d.footD) + ' m' +
          (d.colExisting ? sep + BP.tt('קיימים', 'เดิม', 'قائمة') : '') };
    }
    if (p.hasSlab !== false) out.slab = { title: memberLabel('slab'), sub: BP.n2(BP.concrete(p).total) + ' \u05de"\u05e7' };
    if (d.door) out.door = { title: memberLabel('door'), sub: BP.n1(d.doorW) + '\u00d7' + BP.n1(d.doorH) + 'm' };
    if (d.mezz > 0) out.mezz = { title: memberLabel('mezz'), sub: BP.n1(d.mezz) + 'm' };
    if (d.fence) out.fence = { title: memberLabel('fence'), sub: BP.n1(d.fenceH) + 'm' };
    return out;
  }

  var LAYER_ORDER = ['column','haunch','rafter','girder','purlin','strut','brace','girt',
                     'roof','skylight','ridge','wall','door','gutter',
                     'slab','footing','mezz','fence'];

  // Turning the cladding off to look at the frame is the single most useful
  // thing you can do with a model like this, and it was impossible.
  function layersPanel(p) {
    if (!BP._v3d) return '';
    var present = BP._v3d.groups();
    var pal = Shed3D.PALETTE;
    var html = '';
    LAYER_ORDER.forEach(function (g) {
      if (!present[g]) return;
      var off = BP._v3d.isHidden(g);
      html += '<div class="bp-layer' + (off ? ' off' : '') + '" onclick="BuildPlan.toggleLayer(\'' + g + '\')">' +
        '<span class="bp-sw" style="background:' + (pal[g] || '#999') + ';"></span>' +
        '<span style="flex:1;">' + memberLabel(g).replace('\ud83d\udc46 ', '') + '</span>' +
        '<span style="opacity:.6;font-size:.72rem;">' + (off ? '\u25cb' : '\u25c9') + '</span></div>';
    });
    return html + '<div style="display:flex;gap:6px;margin-top:6px;">' +
      '<button class="bp-btn ghost" style="padding:5px 9px;font-size:.74rem;" ' +
        'onclick="BuildPlan.layersAll(true)">' + BP.tt('הצג הכל', 'แสดงทั้งหมด', 'إظهار الكل') + '</button>' +
      '<button class="bp-btn ghost" style="padding:5px 9px;font-size:.74rem;" ' +
        'onclick="BuildPlan.layersFrame()">' + BP.tt('שלד בלבד', 'เฉพาะโครง', 'الهيكل فقط') + '</button>' +
    '</div>';
  }

  // Named toggleLayer, not layer(): layer() is the Leaflet layer-group
  // accessor above, and a second declaration with the same name silently
  // replaced it for the whole module — which is why footprints stopped
  // appearing on the map.
  BP.toggleLayer = function toggleLayer(g) {
    if (!BP._v3d) return;
    BP._v3d.toggleLayer(g);
    var host = document.getElementById('bpLayers');
    if (host && BP._open) { host.innerHTML = layersPanel(BP.projById(BP._open)); BP.legendPanel(BP.projById(BP._open)); }
  };
  BP.layersAll = function layersAll(show) {
    if (!BP._v3d) return;
    var next = {};
    if (!show) Object.keys(BP._v3d.groups()).forEach(function (g) { next[g] = true; });
    BP._v3d.setHidden(next);
    var host = document.getElementById('bpLayers');
    if (host && BP._open) host.innerHTML = layersPanel(BP.projById(BP._open));
  };
  // Strip everything that hides the steel — the view a fabricator wants.
  BP.layersFrame = function layersFrame() {
    if (!BP._v3d) return;
    BP._v3d.setHidden({ roof:1, wall:1, skylight:1, door:1, fence:1, slab:1, ridge:1, gutter:1 });
    var host = document.getElementById('bpLayers');
    if (host && BP._open) host.innerHTML = layersPanel(BP.projById(BP._open));
  };

  // A legend under the model instead of chips on top of it. Every member
  // group with its colour and quantity, readable at a glance, and clicking
  // one selects it in the 3D view — which is when the single callout
  // appears. Annotation on demand rather than seven labels fighting the
  // drawing they annotate.
  BP.legendPanel = function legendPanel(p) {
    var host = document.getElementById('bpLegend');
    if (!host || !BP._v3d) return;
    var labels = calloutLabels(p);
    var present = BP._v3d.groups();
    var pal = Shed3D.PALETTE;
    var html = '';
    LAYER_ORDER.forEach(function (g) {
      if (!present[g] || !labels[g] || BP._v3d.isHidden(g)) return;
      var l = labels[g];
      html += '<button onclick="BuildPlan.pickMember(\'' + g + '\')" ' +
        'style="display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:9px;' +
        'border:1px solid var(--border,#ccc);background:var(--surface,#fff);color:var(--text,#222);' +
        'font-family:inherit;font-size:.72rem;font-weight:700;cursor:pointer;">' +
        '<span style="width:9px;height:9px;border-radius:2px;background:' + (pal[g]||'#999') + ';"></span>' +
        BP.esc(l.title.replace('\ud83d\udc46 ', '')) +
        (l.sub ? '<span style="opacity:.6;font-weight:600;"> ' + BP.esc(l.sub) + '</span>' : '') +
      '</button>';
    });
    host.innerHTML = html;
  };

  BP.pickMember = function pickMember(g) {
    if (!BP._v3d) return;
    BP._v3d.select(g);
    var el = document.getElementById('bpSel');
    if (el) el.textContent = memberLabel(g);
    BP.swapPanel(g);
  };

  // Tap a member, see what else would carry it. Every candidate shows its
  // utilisation, so the choice is between sections that work rather than a
  // dropdown of every section in the catalogue.
  BP._swapRole = null;
  BP.swapPanel = function swapPanel(role) {
    BP._swapRole = BP.ROLE_KEY[role] ? role : null;
    var host = document.getElementById('bpSwap');
    if (!host) return;
    if (!BP.ROLE_KEY[role] || !BP._open) { host.innerHTML = ''; return; }
    var p = BP.projById(BP._open);
    if (!p) { host.innerHTML = ''; return; }
    var d = p.dims, cur = d[BP.ROLE_KEY[role]];
    var list = BP.candidates(role, d);
    if (!list.length) { host.innerHTML = ''; return; }

    var curR = BP.checkMember(role, cur, d);
    var rows = list.map(function (c) {
      var pct = Math.round(c.util * 100);
      var isCur = c.name === cur;
      var col = c.ok ? (c.util > 0.85 ? '#e08e00' : 'var(--primary,#2d6a4f)') : '#c62828';
      return '<button onclick="BuildPlan.swapTo(\'' + role + '\',\'' + BP.esc(c.name) + '\')" ' +
        'style="display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;' +
        'padding:7px 10px;margin-bottom:4px;border-radius:9px;font-family:inherit;font-size:.78rem;' +
        'cursor:pointer;text-align:start;' +
        'border:' + (isCur ? '2px solid var(--accent,#ff9f43)' : '1px solid var(--border,#ccc)') + ';' +
        'background:var(--surface,#fff);color:var(--text,#222);' + (c.ok ? '' : 'opacity:.62;') + '">' +
        '<span style="font-weight:700;">' + (c.ok ? '\u2713' : '\u2717') + ' ' + BP.esc(c.name) +
          (isCur ? ' \u00b7 ' + BP.tt('נוכחי', 'ปัจจุบัน', 'الحالي') : '') + '</span>' +
        '<span style="white-space:nowrap;color:' + col + ';font-weight:800;">' + pct + '%' +
          '<span style="color:var(--text-muted,#888);font-weight:600;"> \u00b7 ' +
          BP.n1(c.kg) + ' kg/m</span></span></button>';
    }).join('');

    host.innerHTML =
      '<div class="bp-card" style="border:1.5px solid var(--accent,#ff9f43);">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
          '<div style="font-weight:800;">' + memberLabel(role).replace('\ud83d\udc46 ', '') + '</div>' +
          '<button class="bp-btn ghost" style="padding:3px 9px;font-size:.72rem;" ' +
            'onclick="BuildPlan.closeSwap()">\u2715</button></div>' +
        (curR.known
          ? '<div style="font-size:.74rem;color:var(--text-muted,#888);margin:4px 0 8px;">' +
            BP.esc(cur) + ' \u00b7 ' + curR.why + ' \u00b7 ' +
            BP.tt('מוט', 'ช่วง', 'مجاز') + ' ' + BP.n1(curR.span) + ' m \u00b7 ' +
            BP.tt('ניצול', 'การใช้งาน', 'الاستغلال') + ' ' + Math.round(curR.util * 100) + '%</div>'
          : '<div style="height:6px;"></div>') +
        rows +
        '<div style="font-size:.68rem;color:var(--text-muted,#888);margin-top:6px;line-height:1.5;">' +
          '\u26a0\ufe0f ' + BP.tt(
            'בדיקה ראשונית בלבד: עומס אחיד, ללא רוח מרימה, ללא שילוב כפיפה-לחיצה, ללא קריסה לרוחב, ללא חיבורים ושקיעות. נדרש אישור מהנדס.',
            'ตรวจสอบเบื้องต้นเท่านั้น ต้องมีวิศวกรรับรอง',
            'فحص أولي فقط — يلزم اعتماد مهندس') + '</div>' +
      '</div>';
    host.scrollIntoView({ block: 'nearest' });
  };

  BP.swapTo = function swapTo(role, name) {
    var p = BP.projById(BP._open);
    if (!p || !BP.ROLE_KEY[role]) return;
    if (!BP.guardP(p)) return;
    p.dims[BP.ROLE_KEY[role]] = name;
    BP.saveP();
    var r = BP.checkMember(role, name, p.dims);
    if (r.known && !r.ok) {
      BP.toast('\u26a0\ufe0f ' + BP.esc(name) + ' \u00b7 ' +
        BP.tt('ניצול', 'การใช้งาน', 'الاستغلال') + ' ' + Math.round(r.util * 100) + '%');
    } else {
      BP.toast('\u2705 ' + BP.esc(name));
    }
    BP.refreshSections(p);
    BP.pickMember(role);
  };

  // A section changed: everything that shows it is patched in place — the
  // 3D model, its callouts and legend, the readouts and the profile rows.
  // No repaint, so the sheet does not jump and the camera does not reset.
  BP.refreshSections = function refreshSections(p) {
    if (!p) return;
    if (BP._v3d) {
      BP._v3d.update(BP.model3d(p));
      if (BP._v3d.setLabels) BP._v3d.setLabels(calloutLabels(p));
    }
    if (BP.refreshReadouts) BP.refreshReadouts(p);
    BP.legendPanel(p);
    var host = document.getElementById('bpSecRows');
    if (host) host.innerHTML = secRows(p);
    if (BP._swapRole) BP.swapPanel(BP._swapRole);
  };

  BP.closeSwap = function closeSwap() {
    BP._swapRole = null;
    var host = document.getElementById('bpSwap');
    if (host) host.innerHTML = '';
    if (BP._v3d) BP._v3d.select(null);
  };

  function memberLabel(g) {
    var names = {
      column:  BP.tt('עמודים', 'เสา', 'أعمدة'),
      rafter:  BP.tt('קורות גג', 'คาน', 'روافد'),
      purlin:  BP.tt('מרישים', 'แป', 'مرايش'),
      girt:    BP.tt('מסילות קיר', 'แปผนัง', 'مرايش الجدار'),
      roof:    BP.tt('חיפוי גג', 'หลังคา', 'تغطية السقف'),
      wall:    BP.tt('חיפוי קיר', 'ผนัง', 'تغطية الجدار'),
      slab:    BP.tt('משטח בטון', 'พื้นคอนกรีต', 'سطح خرساني'),
      footing: BP.tt('בסיסי עמודים', 'ฐานเสา', 'قواعد الأعمدة'),
      fence:   BP.tt('גדר', 'รั้ว', 'سياج'),
      haunch:  BP.tt('חיזוק פינה (האנץ\')', 'ฮันช์', 'تقوية الركن'),
      strut:   BP.tt('קורת שפה', 'คานชายคา', 'رافدة الحافة'),
      brace:   BP.tt('אלכסוני ייצוב', 'ค้ำยัน', 'دعامات'),
      gutter:  BP.tt('מרזב וניקוז', 'รางน้ำ', 'مزراب'),
      ridge:   BP.tt('רכס גג', 'สันหลังคา', 'قمة السقف'),
      skylight:BP.tt('לוח סקיילייט', 'สกายไลท์', 'لوح إضاءة'),
      door:    BP.tt('דלת/שער', 'ประตู', 'باب'),
      mezz:    BP.tt('גלריה', 'ชั้นลอย', 'ميزانين'),
      girder:  BP.tt('קורת אורך מסבכית', 'คานตามยาวโครงถัก', 'عارضة طولية شبكية')
    };
    if (/^free:/.test(String(g))) {
      var fid = String(g).slice(5), hit = null;
      if (BP._open) {
        var pp = BP.projById(BP._open);
        (pp && pp.free || []).forEach(function (f) { if (String(f.id) === fid) hit = f; });
      }
      return '\ud83d\udc46 ' + (hit ? (hit.name || freeKindLabel(hit.kind)) : BP.tt('אלמנט חופשי', 'ชิ้นส่วนอิสระ', 'عنصر حر'));
    }
    return '\ud83d\udc46 ' + (names[g] || g);
  }
  function freeKindLabel(k) {
    return k === 'member' ? BP.tt('פרופיל / קורה', 'โปรไฟล์/คาน', 'مقطع / جسر') : BP.tt('קופסה / קיר', 'กล่อง/ผนัง', 'صندوق / جدار');
  }

  // What the slab is made of, and the thickness controls that go with it.
  function surfaceSel(id, d) {
    var o = [['concrete', BP.tt('בטון', 'คอนกรีต', 'خرسانة')],
             ['asphalt', BP.tt('אספלט על מצע מהודק', 'แอสฟัลต์บนชั้นรองบดอัด', 'أسفلت على طبقة مدكوكة')],
             ['base', BP.tt('מצע מהודק', 'ชั้นรองบดอัด', 'طبقة أساس مدكوكة')]];
    return '<div style="grid-column:1/-1;"><div class="bp-lbl">' + BP.tt('סוג משטח', 'ชนิดพื้น', 'نوع السطح') + '</div>' +
      '<select class="bp-in" onchange="BuildPlan._dim(' + id + ',\'surface\',this.value)">' +
      o.map(function (x) { return '<option value="' + x[0] + '"' + (d.surface === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') +
      '</select></div>';
  }
  function surfaceCtls(id, d, concreteLabel) {
    if (d.surface === 'asphalt') {
      return ctl(id, 'slabTh', BP.tt('עובי אספלט (מ\')', 'หนาแอสฟัลต์', 'سماكة الأسفلت'), d.slabTh, 0.03, 0.2, 0.01) +
        ctl(id, 'baseTh', BP.tt('עובי מצע (מ\')', 'หนาชั้นรอง', 'سماكة الطبقة'), d.baseTh, 0.1, 0.8, 0.05);
    }
    if (d.surface === 'base') return ctl(id, 'baseTh', BP.tt('עובי מצע (מ\')', 'หนาชั้นรอง', 'سماكة الطبقة'), d.baseTh, 0.1, 0.8, 0.05);
    return ctl(id, 'slabTh', concreteLabel, d.slabTh, 0.08, 0.5, 0.01);
  }

  function designTab(p) {
    var id = p.id, d = p.dims;

    if (p.type === 'slab') {
      var hs = '<div class="bp-split">' +
        '<div class="bp-stick"><div class="bp-card">' + BP.svg(p) + '</div>' +
          '<div class="bp-card"><div class="bp-lbl">' +
            BP.tt('נתונים מחושבים', 'ค่าที่คำนวณ', 'قيم محسوبة') + '</div>' +
            '<div id="bpRead"></div></div></div>' +
        '<div class="bp-pane">' +
          '<details class="bp-acc" open><summary>' + BP.tt('מידות', 'ขนาด', 'الأبعاد') + '</summary><div>' +
          '<div class="bp-grid">' +
            ctl(id, 'length', BP.tt('אורך (מ\')', 'ยาว', 'الطول'), d.length, 2, 80, 0.5) +
            ctl(id, 'span',   BP.tt('רוחב (מ\')', 'กว้าง', 'العرض'), d.span, 2, 40, 0.5) +
            surfaceSel(id, d) +
            surfaceCtls(id, d, BP.tt('עובי (מ\')', 'หนา', 'السماكة')) +
            ctl(id, 'waste',  BP.tt('פחת %', 'เผื่อ %', 'هدر %'), d.waste, 0, 25, 1) +
          '</div>' +
          (p.footprintArea > 0 ? '<div style="font-size:.78rem;color:var(--accent,#ff9f43);margin-top:8px;">' +
            '\ud83d\uddfa ' + BP.tt('השטח נלקח מהמצולע במפה', 'ใช้พื้นที่จากแผนที่', 'المساحة من الخريطة') +
            ': ' + BP.n1(p.footprintArea) + ' \u05de"\u05e8</div>' : '') +
          '</div></details>' +
        '</div></div>';
      return hs;
    }

    var g = BP.geom(d), ft = BP.footing(d), con = BP.concrete(p);

    // Five buttons wrapping onto three lines on a phone, of which four are
    // always wrong. A dropdown states which one is loaded and costs one tap
    // to change — and applyModel() overwrites the dimensions, so it should
    // not be the easiest thing on the panel to hit by accident.
    var models = '<select class="bp-in" onchange="BuildPlan.applyModel(' + id + ',this.value)">' +
      '<option value="">' +
        (d._model ? BP.tt('החלף דגם…', 'เปลี่ยนแบบ…', 'تغيير النموذج…')
                  : BP.tt('בחר דגם התחלתי…', 'เลือกแบบเริ่มต้น…', 'اختر نموذجاً…')) + '</option>' +
      Object.keys(BP.MODELS).map(function (k) {
        return '<option value="' + k + '"' + (d._model === k ? ' selected' : '') + '>' +
          BP.esc(BP.pick(BP.MODELS[k].label)) + '</option>';
      }).join('') +
      ((BP.P.myModels || []).length
        ? '<optgroup label="' + BP.esc(BP.tt('המודלים שלנו', 'โมเดลของเรา', 'نماذجنا')) + '">' +
            BP.P.myModels.map(function (m) {
              return '<option value="my:' + BP.esc(m.id) + '"' + (d._model === 'my:' + m.id ? ' selected' : '') + '>\ud83d\udce6 ' + BP.esc(m.name) + '</option>';
            }).join('') + '</optgroup>'
        : '') + '</select>';

    // Left column holds the model and the derived numbers and stays put;
    // the right column scrolls. Previously every panel was stacked in one
    // list, so by the time you reached the foundation sliders the drawing
    // they affect was far off screen.
    return '<div class="bp-split">' +
      '<div class="bp-stick">' +
'<div class="bp-card">' +
        '<div id="bp3d" style="height:min(46vh,440px);border-radius:12px;overflow:hidden;' +
          'background:radial-gradient(circle at 50% 30%,rgba(255,255,255,.06),rgba(0,0,0,.25));"></div>' +
        '<div id="bpLegend" style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px;"></div>' +
        '<div id="bpSwap" style="margin-top:8px;"></div>' +
        '<div style="display:flex;justify-content:space-between;gap:8px;margin-top:6px;flex-wrap:wrap;">' +
          '<span style="font-size:.74rem;color:var(--text-muted,#888);">' +
            BP.tt('גרירה = סיבוב \u00b7 Shift+גרירה = הזזה \u00b7 גלגלת = זום \u00b7 לחיצה = בחירה',
               'ลาก=หมุน Shift=เลื่อน ล้อ=ซูม แตะ=เลือก',
               'سحب=تدوير \u00b7 Shift=تحريك \u00b7 عجلة=تكبير \u00b7 نقر=تحديد') + '</span>' +
          '<span id="bpSel" style="font-size:.78rem;font-weight:800;color:var(--accent,#ff9f43);"></span>' +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">' +
          '<button class="bp-btn ghost" style="padding:6px 10px;font-size:.74rem;" ' +
            'onclick="BuildPlan.view3d(-0.62,0.42)">\u2934 ' + BP.tt('איזומטרי', 'ไอโซ', 'أيزومتري') + '</button>' +
          '<button class="bp-btn ghost" style="padding:6px 10px;font-size:.74rem;" ' +
            'onclick="BuildPlan.view3d(0,0.02)">\u25ad ' + BP.tt('חזית', 'ด้านหน้า', 'واجهة') + '</button>' +
          '<button class="bp-btn ghost" style="padding:6px 10px;font-size:.74rem;" ' +
            'onclick="BuildPlan.view3d(1.5708,0.02)">\u25b1 ' + BP.tt('צד', 'ด้านข้าง', 'جانب') + '</button>' +
          '<button class="bp-btn ghost" style="padding:6px 10px;font-size:.74rem;" ' +
            'onclick="BuildPlan.view3d(0,1.35)">\u2b1c ' + BP.tt('מבט על', 'ด้านบน', 'علوي') + '</button>' +
          '<button class="bp-btn ghost" style="padding:6px 10px;font-size:.74rem;" ' +
            'onclick="BuildPlan.resetView()">\u21ba ' + BP.tt('איפוס', 'รีเซ็ต', 'إعادة') + '</button>' +
        '</div>' +
        // To the linked maintenance job's quote: the view as framed here, or
        // a picture from the device. Both land as job photos marked for the
        // quote, where they can be captioned, untagged or deleted.
        (p.maintId ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">' +
          '<button class="bp-btn ghost" style="padding:6px 10px;font-size:.74rem;" ' +
            'onclick="BuildPlan.viewToQuote(' + p.id + ')">\ud83d\udcf8 ' + BP.tt('צרף את המבט להצעת המחיר', 'แนบมุมมองนี้ในใบเสนอราคา', 'أرفق هذا المنظر بعرض السعر') + '</button>' +
          '<button class="bp-btn ghost" style="padding:6px 10px;font-size:.74rem;" ' +
            'onclick="BuildPlan.fileToQuote(' + p.id + ')">\ud83d\udcce ' + BP.tt('העלה איור להצעת המחיר', 'อัปโหลดภาพประกอบ', 'ارفع رسماً لعرض السعر') + '</button>' +
        '</div>' : '') +
        // Tape and pins. A tap in measure mode starts a dimension, a second
        // tap ends it; a tap in pin mode drops a numbered marker with a
        // note. Both snap to member corners and are saved with the project.
        '<div id="bpTools" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;align-items:center;">' +
          toolBtn('orbit', '\u270b ' + BP.tt('סיבוב', 'หมุน', 'تدوير')) +
          toolBtn('measure', '\ud83d\udccf ' + BP.tt('מד מטר', 'ตลับเมตร', 'شريط قياس')) +
          toolBtn('pin', '\ud83d\udccd ' + BP.tt('סימון', 'ปักหมุด', 'علامة')) +
          BP.axisBar() +
          '<span style="font-size:.72rem;color:var(--text-muted,#888);">' +
            BP.tt('נצמד לפינות · לחיצה על תווית = מחיקה', 'สแนปมุม · แตะป้าย=ลบ', 'يلتقط الزوايا · نقر على البطاقة = حذف') + '</span>' +
        '</div>' +
        marksList(p) +
      '</div>' +
        '<div class="bp-card"><div class="bp-lbl" style="margin-bottom:4px;">' +
          BP.tt('נתונים מחושבים', 'ค่าที่คำนวณ', 'قيم محسوبة') + '</div>' +
          '<div id="bpRead"></div></div>' +
        freeCard(p) +
      '</div>' +

      '<div class="bp-pane">' +
        // What this project contains at all. A gate on its own is a project;
        // so is a slab. Forcing every project to be a shed is what put
        // 4.5 tonnes of steel on a gate.
        '<details class="bp-acc" open><summary>' +
          BP.tt('רכיבי הפרויקט', 'ส่วนประกอบ', 'مكونات المشروع') + '</summary><div>' +
          '<div style="display:flex;gap:14px;flex-wrap:wrap;font-size:.82rem;">' +
            '<label><input type="checkbox"' + (p.hasStruct !== false ? ' checked' : '') +
              ' onchange="BuildPlan._comp(' + id + ',\'hasStruct\',this.checked)"> ' +
              BP.tt('שלד / סככה', 'โครงสร้าง', 'هيكل') + '</label>' +
            '<label><input type="checkbox"' + (p.hasSlab !== false ? ' checked' : '') +
              ' onchange="BuildPlan._comp(' + id + ',\'hasSlab\',this.checked)"> ' +
              BP.tt('משטח בטון', 'พื้นคอนกรีต', 'سطح خرساني') + '</label>' +
          '</div>' +
          '<div style="font-size:.74rem;color:var(--text-muted,#888);margin-top:6px;">' +
            BP.tt('שערים ומבני מגורים נוספים בלשוניות שלהם', 'ประตูและที่พักในแท็บแยก',
               'البوابات والسكن في تبويباتها') + '</div>' +
        '</div></details>' +

        '<details class="bp-acc" open><summary>' +
          BP.tt('דגם התחלתי', 'แบบเริ่มต้น', 'نموذج أولي') + '</summary><div>' +

      '<div style="display:flex;gap:6px;flex-wrap:wrap;">' + models + '</div>' +
        '</div></details>' +

        '<details class="bp-acc" open><summary>' +
          BP.tt('שכבות תצוגה', 'เลเยอร์', 'طبقات العرض') + '</summary>' +
          '<div id="bpLayers">' + layersPanel(p) + '</div></details>' +

        '<details class="bp-acc" open><summary>' +
          BP.tt('מידות עיקריות', 'ขนาดหลัก', 'الأبعاد الرئيسية') + '</summary><div>' +
          '<div class="bp-grid">' +
            ctl(id, 'span',   BP.tt('מפתח (מ\')', 'ช่วงกว้าง', 'الباع'), d.span, 4, 40, 0.5) +
            ctl(id, 'length', BP.tt('אורך (מ\')', 'ยาว', 'الطول'), d.length, 4, 100, 0.5) +
            ctl(id, 'eaves',  BP.tt('גובה עמוד (מ\')', 'สูงเสา', 'ارتفاع العمود'), d.eaves, 2, 12, 0.1) +
            ctl(id, 'bay',    BP.tt('מרווח מסגרות (מ\')', 'ระยะเฟรม', 'تباعد الإطارات'), d.bay, 2, 10, 0.5) +
            ctl(id, 'pitch',  BP.tt('שיפוע גג (\u00b0)', 'ความชัน', 'الميل'), d.pitch, 0, 35, 1) +
            ctl(id, 'waste',  BP.tt('פחת %', 'เผื่อ %', 'هدر %'), d.waste, 0, 25, 1) +
          '</div>' +
          '<div id="bpBayWarn" style="font-size:.75rem;color:var(--accent,#ff9f43);margin-top:6px;">' +
            (Math.abs(g.actualBay - d.bay) > 0.05
              ? '\u26a0\ufe0f ' + BP.tt('המרווח הותאם ל-', 'ปรับระยะเป็น ', 'تم ضبط التباعد إلى ') +
                BP.n1(g.actualBay) + ' m ' +
                BP.tt('כדי לחלק את האורך שווה בשווה', 'เพื่อแบ่งเท่ากัน', 'لتقسيم متساوٍ')
              : '') + '</div>' +
        '</div></details>' +

        '<details class="bp-acc"><summary>' +
          BP.tt('גג וחיפוי', 'หลังคา', 'السقف والتغطية') + '</summary><div>' +
'<div class="bp-grid">' +
        '<div><div class="bp-lbl">' + BP.tt('סוג גג', 'ชนิดหลังคา', 'نوع السقف') + '</div>' +
          '<select class="bp-in" onchange="BuildPlan._dim(' + id + ',\'roofType\',this.value)">' +
            '<option value="gable"' + (d.roofType === 'gable' ? ' selected' : '') + '>' +
              BP.tt('אגוזי (שני שיפועים)', 'จั่ว', 'جملوني') + '</option>' +
            '<option value="mono"' + (d.roofType === 'mono' ? ' selected' : '') + '>' +
              BP.tt('חד-שיפועי', 'เพิงหมาแหงน', 'ميل واحد') + '</option></select></div>' +
        '<div><div class="bp-lbl">' + BP.tt('קווי עמודים', 'แนวเสา', 'خطوط الأعمدة') + '</div>' +
          '<select class="bp-in" onchange="BuildPlan._dim(' + id + ',\'colLines\',this.value)">' +
            '<option value="2"' + (d.colLines !== 3 ? ' selected' : '') + '>2 \u2014 ' +
              BP.tt('מסגרת פורטל', 'โครงประตู', 'إطار بوابي') + '</option>' +
            '<option value="3"' + (d.colLines === 3 ? ' selected' : '') + '>3 \u2014 ' +
              BP.tt('עמודים גם באמצע', 'มีเสากลาง', 'أعمدة وسطية') + '</option></select></div>' +
        '<div><div class="bp-lbl">' + BP.tt('עמודים בכל', 'เสาทุก', 'أعمدة كل') + '</div>' +
          '<select class="bp-in" onchange="BuildPlan._dim(' + id + ',\'colEvery\',this.value)">' +
            [1, 2, 3, 4, 5, 6].map(function (n) {
              return '<option value="' + n + '"' + (d.colEvery === n ? ' selected' : '') + '>' +
                (n === 1 ? BP.tt('כל מסגרת', 'ทุกเฟรม', 'كل إطار')
                         : n + ' ' + BP.tt('מסגרות (קורת אורך)', 'เฟรม (คานตามยาว)', 'إطارات (عارضة طولية)')) +
                '</option>';
            }).join('') + '</select></div>' +
        ctl(id, 'colH', BP.tt('גובה עמוד בפועל (0 = עד הגג)', 'ความสูงเสาจริง', 'ارتفاع العمود الفعلي'), d.colH, 0, 12, 0.1) +
        (d.colEvery > 1 || d.girderD > 0
          ? ctl(id, 'girderD', BP.tt('עומק קורת אורך (מ\')', 'ความลึกคานตามยาว', 'عمق العارضة الطولية'), BP.girderDepth(d), 0.3, 2, 0.05)
          : '') +
        // Built from the catalogue, because the model stores the PRODUCT.
        // These used to offer a three-value enum while the model held a
        // product name, so nothing ever matched: the box showed the first
        // option and the takeoff billed whatever was really stored. That is
        // the "פאנל 5 I never chose" — it was the default, displayed as
        // something else.
        '<div><div class="bp-lbl">' + BP.tt('חיפוי גג', 'วัสดุหลังคา', 'مادة السقف') + '</div>' +
          cladSelect(id, 'roofClad', d.roofClad) +
          '<label style="display:flex;gap:6px;align-items:center;font-size:.78rem;margin-top:4px;cursor:pointer;">' +
            '<input type="checkbox"' + (d.roofShow ? ' checked' : '') + ' onchange="BuildPlan._dim(' + id + ',\'roofShow\',this.checked)">' +
            BP.tt('הצג פחי גג בתלת־ממד (תצוגה בלבד)', 'แสดงแผ่นหลังคาใน 3D', 'اعرض ألواح السقف ثلاثياً') + '</label></div>' +
        '<div><div class="bp-lbl">' + BP.tt('קירות', 'ผนัง', 'الجدران') + '</div>' +
          '<select class="bp-in" onchange="BuildPlan._dim(' + id + ',\'wallMode\',this.value)">' +
            '<option value="full"' + (d.wallMode === 'full' ? ' selected' : '') + '>' +
              BP.tt('סגור', 'ปิด', 'مغلق') + '</option>' +
            '<option value="half"' + (d.wallMode === 'half' ? ' selected' : '') + '>' +
              BP.tt('חצי גובה', 'ครึ่ง', 'نصف') + '</option>' +
            '<option value="open"' + (d.wallMode === 'open' ? ' selected' : '') + '>' +
              BP.tt('פתוח', 'เปิด', 'مفتوح') + '</option></select></div>' +
        '<div><div class="bp-lbl">' + BP.tt('חיפוי קיר', 'วัสดุผนัง', 'مادة الجدار') + '</div>' +
          cladSelect(id, 'wallClad', d.wallClad) + '</div>' +
      '</div>' +
      '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:.8rem;">' +
        '<label><input type="checkbox"' + (d.colExisting ? ' checked' : '') +
          ' onchange="BuildPlan._dim(' + id + ',\'colExisting\',this.checked)"> ' +
          BP.tt('עמודים קיימים (לא בכתב הכמויות)', 'เสาเดิม (ไม่คิดในบัญชี)', 'أعمدة قائمة (خارج الكميات)') + '</label>' +
        '<label><input type="checkbox"' + (d.fence ? ' checked' : '') +
          ' onchange="BuildPlan._dim(' + id + ',\'fence\',this.checked)"> ' +
          BP.tt('גידור היקפי', 'รั้วรอบ', 'سياج محيطي') + '</label>' +
        (d.fence ? '<label style="font-size:.78rem;">' + BP.tt('גובה', 'สูง', 'ارتفاع') +
          ' <input type="number" step="0.1" value="' + d.fenceH + '" style="width:60px;" class="bp-in" ' +
          'onchange="BuildPlan._dim(' + id + ',\'fenceH\',this.value)"></label>' +
          '<label style="font-size:.78rem;">' + BP.tt('מרחק מהמבנה', 'ระยะห่าง', 'المسافة') +
          ' <input type="number" step="0.5" value="' + d.fenceOff + '" style="width:60px;" class="bp-in" ' +
          'onchange="BuildPlan._dim(' + id + ',\'fenceOff\',this.value)"></label>' : '') +
      '</div></div>' +
        '</details>' +

        '<details class="bp-acc"><summary>' +
          BP.tt('שלד ורכיבים', 'โครงสร้าง', 'الهيكل والمكونات') + '</summary><div>' +

        '<div class="bp-grid">' +
          '<div><div class="bp-lbl">' + BP.tt('סוג קורת גג', 'ชนิดคาน', 'نوع الرافدة') + '</div>' +
            '<select class="bp-in" onchange="BuildPlan._dim(' + id + ',\'rafterType\',this.value)">' +
              '<option value="solid"' + (d.rafterType === 'solid' ? ' selected' : '') + '>' +
                BP.tt('קורה מלאה (H/IPE)', 'คานตัน', 'رافدة صلبة') + '</option>' +
              '<option value="truss"' + (d.rafterType === 'truss' ? ' selected' : '') + '>' +
                BP.tt('סבכה / רפפה', 'โครงถัก', 'جملون شبكي') + '</option></select></div>' +
          (d.rafterType === 'truss'
            ? ctl(id, 'trussDepth', BP.tt('גובה סבכה (מ\')', 'ความลึก', 'عمق الجملون'), d.trussDepth, 0.3, 2, 0.05) +
              ''
            : '') +
          ctl(id, 'skylights', BP.tt('רצועות סקיילייט', 'สกายไลท์', 'شرائط إضاءة'), d.skylights, 0, 6, 1) +
          ctl(id, 'leanTo', BP.tt('סככת צד (מ\')', 'เพิงข้าง', 'جناح جانبي'), d.leanTo, 0, 10, 0.5) +
          ctl(id, 'mezz', BP.tt('עומק גלריה (מ\')', 'ชั้นลอย', 'عمق الميزانين'), d.mezz, 0, 12, 0.5) +
          (d.mezz > 0 ? ctl(id, 'mezzH', BP.tt('גובה גלריה (מ\')', 'สูงชั้นลอย', 'ارتفاع الميزانين'), d.mezzH, 2, 6, 0.1) : '') +
        '</div>' +
        '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:.8rem;">' +
          '<label><input type="checkbox"' + (d.haunch ? ' checked' : '') +
            ' onchange="BuildPlan._dim(' + id + ',\'haunch\',this.checked)"> ' +
            BP.tt('חיזוק פינה', 'ฮันช์', 'تقوية الركن') + '</label>' +
          '<label><input type="checkbox"' + (d.taper ? ' checked' : '') +
            ' onchange="BuildPlan._dim(' + id + ',\'taper\',this.checked)"> ' +
            BP.tt('עמוד משתנה', 'เสาเรียว', 'عمود متغير') + '</label>' +
          '<label><input type="checkbox"' + (d.bracing ? ' checked' : '') +
            ' onchange="BuildPlan._dim(' + id + ',\'bracing\',this.checked)"> ' +
            BP.tt('אלכסוני ייצוב', 'ค้ำยัน', 'دعامات') + '</label>' +
          (d.bracing
            ? '<select class="bp-in" style="max-width:190px;" onchange="BuildPlan._dim(' + id + ',\'braceType\',this.value)">' +
                '<option value="girt"' + (d.braceType !== 'cable' ? ' selected' : '') + '>' +
                  BP.tt('פרופיל (מסילה)', 'โปรไฟล์', 'مقطع') + '</option>' +
                '<option value="cable"' + (d.braceType === 'cable' ? ' selected' : '') + '>' +
                  BP.tt('כבלים + מותחנים', 'สายเคเบิล', 'كابلات') + '</option></select>'
            : '') +

          '<label><input type="checkbox"' + (d.gutter ? ' checked' : '') +
            ' onchange="BuildPlan._dim(' + id + ',\'gutter\',this.checked)"> ' +
            BP.tt('מרזבים', 'รางน้ำ', 'مزاريب') + '</label>' +
          '<label><input type="checkbox"' + (d.door ? ' checked' : '') +
            ' onchange="BuildPlan._dim(' + id + ',\'door\',this.checked)"> ' +
            BP.tt('שער', 'ประตู', 'بوابة') + '</label>' +
        '</div>' +
        (d.door ? '<div class="bp-grid" style="margin-top:6px;">' +
          ctl(id, 'doorW', BP.tt('רוחב שער', 'กว้างประตู', 'عرض البوابة'), d.doorW, 1, 12, 0.5) +
          ctl(id, 'doorH', BP.tt('גובה שער', 'สูงประตู', 'ارتفاع البوابة'), d.doorH, 1.8, 8, 0.1) +
        '</div>' : '') +
      '</div>' +
        '</details>' +

        '<details class="bp-acc"><summary>' +
          BP.tt('פרופילים', 'โปรไฟล์', 'المقاطع') + '</summary><div>' +
'<div id="bpSecRows">' + secRows(p) + '</div>' +
      '<div style="font-size:.72rem;color:var(--text-muted,#888);margin-top:6px;">' +
        BP.tt('⬇ כובד · ⬆ יניקת רוח (חריגה = אדום). חברי הסבכה נבדקים לכוח שבחבר עצמו (N = M / עומק הסבכה). בדיקה ראשונית בלבד; קורות האורך – משקל בלבד.',
              '⬇ น้ำหนัก · ⬆ แรงยกลม (เกิน = แดง) ตรวจเบื้องต้นเท่านั้น', '⬇ الوزن · ⬆ رفع الرياح (تجاوز = أحمر). فحص أولي فقط') + '</div>' +
      '<div class="bp-grid" style="margin-top:6px;">' +
        ctl(id, 'windQp', BP.tt('לחץ רוח qp (kN/m²)', 'แรงลม qp', 'ضغط الرياح qp'), d.windQp, 0.3, 2, 0.01) +
      '</div>' +
    '</div>' +
        '</details>' +

        '<details class="bp-acc"><summary>' +
          BP.tt('ביסוס עמודים', 'ฐานราก', 'أساسات الأعمدة') + '</summary><div>' +

        '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:6px;font-size:.8rem;">' +
          '<label><input type="checkbox"' + (d.footings ? ' checked' : '') +
            ' onchange="BuildPlan._dim(' + id + ',\'footings\',this.checked)"> ' +
            BP.tt('בסיסים בודדים', 'ฐานแยก', 'قواعد منفصلة') + '</label></div>' +
        '<div class="bp-grid">' +
          ctl(id, 'footW', BP.tt('צלע בסיס (מ\')', 'ด้านฐาน', 'ضلع القاعدة'), d.footW, 0.4, 3, 0.1) +
          ctl(id, 'footD', BP.tt('עומק בסיס (מ\')', 'ลึกฐาน', 'عمق القاعدة'), d.footD, 0.4, 2.5, 0.1) +
          (p.hasSlab ? surfaceSel(id, d) + surfaceCtls(id, d, BP.tt('עובי משטח (מ\')', 'หนาพื้น', 'سماكة السطح')) : ctl(id, 'slabTh', BP.tt('עובי משטח (מ\')', 'หนาพื้น', 'سماكة السطح'), d.slabTh, 0.08, 0.5, 0.01)) +
          ctl(id, 'soilBearing', BP.tt('כושר נשיאה (kPa)', 'กำลังรับดิน', 'تحمل التربة'), d.soilBearing, 60, 400, 10) +
        '</div>' +
        '<div id="bpFound" style="margin-top:8px;">' + BP.footingSummary(p) + '</div>' +
        rebarPanel(p) +
        '<div style="font-size:.72rem;color:var(--text-muted,#888);margin-top:6px;">\u26a0\ufe0f ' +
          BP.tt('הערכה ראשונית בלבד: עומס אחיד, ללא רוח/מומנט, קרקע הומוגנית. נדרש אישור מהנדס וסקר קרקע.',
             'ประมาณการเบื้องต้นเท่านั้น ต้องมีวิศวกรรับรอง',
             'تقدير أولي فقط — يلزم اعتماد مهندس وتقرير تربة') + '</div>' +
      '</div>' +
        '</details>' +

        '<details class="bp-acc"><summary>' +
          BP.tt('סביבה ותאורה', 'สภาพแวดล้อม', 'البيئة والإضاءة') + '</summary><div>' +

        '<div class="bp-grid">' +
          '<div><div class="bp-lbl">' + BP.tt('כיוון שמש', 'ทิศดวงอาทิตย์', 'اتجاه الشمس') + '</div>' +
            '<input class="bp-rng" type="range" min="0" max="360" step="5" value="' + d.sunAz + '" ' +
              'oninput="BuildPlan.sun(' + id + ',\'sunAz\',this.value)"></div>' +
          '<div><div class="bp-lbl">' + BP.tt('גובה שמש', 'มุมสูง', 'ارتفاع الشمس') + '</div>' +
            '<input class="bp-rng" type="range" min="8" max="88" step="2" value="' + d.sunEl + '" ' +
              'oninput="BuildPlan.sun(' + id + ',\'sunEl\',this.value)"></div>' +
        '</div>' +
        '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:.8rem;">' +
        '<div class="bp-grid" style="margin-top:8px;">' +
          '<div><div class="bp-lbl">' + BP.tt('סרגל קנה מידה', 'อ้างอิงมาตราส่วน', 'مرجع المقياس') + '</div>' +
            '<select class="bp-in" onchange="BuildPlan._dim(' + id + ',\'scaleRef\',this.value)">' +
              '<option value="staff"' + (d.scaleRef === 'staff' ? ' selected' : '') + '>' +
                BP.tt('מוט מדידה מדורג', 'ไม้วัดระดับ', 'قضيب قياس') + '</option>' +
              '<option value="person"' + (d.scaleRef === 'person' ? ' selected' : '') + '>' +
                BP.tt('דמות אדם 1.75 מ\'', 'คน 1.75 ม.', 'شخص 1.75 م') + '</option>' +
              '<option value="palm"' + (d.scaleRef === 'palm' ? ' selected' : '') + '>' +
                BP.tt('דקל עם סקאלה', 'ปาล์มมีมาตราส่วน', 'نخلة بمقياس') + '</option>' +
              '<option value="none"' + (d.scaleRef === 'none' ? ' selected' : '') + '>' +
                BP.tt('ללא', 'ไม่มี', 'بدون') + '</option></select></div>' +
          (d.scaleRef === 'palm'
            ? ctl(id, 'scaleH', BP.tt('גובה הדקל (מ\')', 'สูงปาล์ม', 'ارتفاع النخلة'), d.scaleH, 3, 20, 0.5)
            : '') +
        '</div>' +
        '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:.8rem;">' +
          '<label><input type="checkbox"' + (d.mapGround ? ' checked' : '') +
            ' onchange="BuildPlan._dim(' + id + ',\'mapGround\',this.checked)"> ' +
            BP.tt('רקע לוויין מהמפה', 'ภาพดาวเทียม', 'صورة الأقمار') + '</label>' +
          '<label><input type="checkbox"' + (d.callouts ? ' checked' : '') +
            ' onchange="BuildPlan._dim(' + id + ',\'callouts\',this.checked)"> ' +
            BP.tt('סימוני רכיבים', 'ป้ายกำกับ', 'وسوم المكونات') + '</label>' +
          '<label><input type="checkbox"' + (d.shadows ? ' checked' : '') +
            ' onchange="BuildPlan._dim(' + id + ',\'shadows\',this.checked)"> ' +
            BP.tt('צללים', 'เงา', 'ظلال') + '</label>' +
          '<label><input type="checkbox"' + (d.dims ? ' checked' : '') +
            ' onchange="BuildPlan._dim(' + id + ',\'dims\',this.checked)"> ' +
            BP.tt('מידות', 'ขนาด', 'أبعاد') + '</label>' +
        '</div>' +
        '</div></div></details>' +
      '</div></div>';
  }

  // ── זיון ──────────────────────────────────────────────────────────────
  // The cage was always priced and never drawn, so the numbers behind
  // 'ברזל זיון' lived nowhere the user could see or change them. These are
  // those numbers, in the panel next to the pad they belong to, with the
  // detail drawing underneath so a change is visible immediately.
  //
  // `path` is what the setter writes through: 'dims' for the structure's
  // own footings, 'gate:N' for the Nth gate's post foundations. One builder
  // for both, because it is one cage either way.
  function rebarCtl(setter, key, label, val, min, max, step) {
    return '<div><div class="bp-lbl">' + label +
        ' <b style="color:var(--accent,#ff9f43);">' + val + '</b></div>' +
      '<input class="bp-rng" type="range" min="' + min + '" max="' + max + '" step="' + step +
        '" value="' + val + '" onchange="' + setter + '(\'' + key + '\',this.value)"></div>';
  }
  function diamSel(setter, key, label, val) {
    var list = (typeof Rebar !== 'undefined') ? Rebar.DIAM : [8, 10, 12, 14, 16, 20];
    var o = list.map(function (dd) {
      return '<option value="' + dd + '"' + (Number(val) === dd ? ' selected' : '') + '>\u00d8' +
        dd + '</option>';
    }).join('');
    return '<div><div class="bp-lbl">' + label + '</div>' +
      '<select class="bp-in" onchange="' + setter + '(\'' + key + '\',this.value)">' + o +
      '</select></div>';
  }

  // ── a scanned plan's frame, as one of our parametric models ─────────
  // Span and length are the extent of the two grid directions (lettered
  // lines run across the span, numbered ones along the length); the bay is
  // the typical spacing of the numbered lines. The roof follows the
  // column heights read per lettered line: unequal outer lines are a mono
  // pitch, a taller interior line a gable. What was not read is said, not
  // guessed silently.
  BP.frameToDims = function frameToDims(f, base) {
    base = base || {};
    var notes = [], dm = {};
    var sortP = function (a) { return (a || []).filter(function (q) { return q.p != null && isFinite(q.p); }).slice().sort(function (u, v) { return u.p - v.p; }); };
    var xs = sortP(f && f.x), ys = sortP(f && f.y);
    if (xs.length < 2 || ys.length < 2) return { ok: false, notes: [BP.tt('בתוכנית אין מספיק קווי רשת עם מיקום כדי לגזור מידות', 'ไม่มีเส้นกริดพอ', 'لا خطوط شبكة كافية')] };
    dm.length = Math.round((xs[xs.length - 1].p - xs[0].p) * 100) / 100;
    dm.span = Math.round((ys[ys.length - 1].p - ys[0].p) * 100) / 100;
    var gaps = []; for (var i = 1; i < xs.length; i++) gaps.push(xs[i].p - xs[i - 1].p);
    gaps.sort(function (a, b) { return a - b; });
    dm.bay = Math.round(gaps[Math.floor(gaps.length / 2)] * 100) / 100;
    var h = (f && f.h) || {}, hv = function (a) { var v = h[a.n]; return (v != null && isFinite(v)) ? Number(v) : null; };
    var h0 = hv(ys[0]), h1 = hv(ys[ys.length - 1]);
    var inner = ys.slice(1, -1).map(function (a) { return { a: a, h: hv(a) }; }).filter(function (q) { return q.h != null; });
    var deg = function (rise, run) { return Math.round(Math.atan2(rise, run) * 180 / Math.PI * 10) / 10; };
    if (h0 == null && h1 == null) {
      dm.eaves = Number(base.eaves) || 4; dm.roofType = 'gable'; dm.pitch = Number(base.pitch) || 8;
      notes.push(BP.tt('גובה העמודים לא נקרא — הוגדר', 'ไม่พบความสูง', 'لم يُقرأ الارتفاع') + ' ' + dm.eaves + ' m');
      notes.push(BP.tt('שיפוע הגג לא נקרא — הוגדר', 'ไม่พบความลาด', 'لم يُقرأ الميل') + ' ' + dm.pitch + '\u00b0');
    } else if (h0 != null && h1 != null && Math.abs(h0 - h1) > 0.05) {
      dm.roofType = 'mono'; dm.eaves = Math.min(h0, h1); dm.pitch = deg(Math.abs(h1 - h0), dm.span);
    } else {
      var hh = h0 != null ? h0 : h1; dm.eaves = hh; dm.roofType = 'gable';
      var top = inner.filter(function (q) { return q.h > hh + 0.05; }).sort(function (u, v) { return v.h - u.h; })[0];
      if (top) dm.pitch = deg(top.h - hh, Math.min(top.a.p - ys[0].p, ys[ys.length - 1].p - top.a.p) || dm.span / 2);
      else { dm.pitch = Number(base.pitch) || 8; notes.push(BP.tt('שיפוע הגג לא נקרא — הוגדר', 'ไม่พบความลาด', 'لم يُقرأ الميل') + ' ' + dm.pitch + '\u00b0'); }
      if (h0 == null || h1 == null) notes.push(BP.tt('נקרא גובה לצד אחד בלבד — הצד השני הונח שווה', 'อ่านความสูงได้ด้านเดียว', 'قُرئ ارتفاع جانب واحد'));
    }
    var sec = (f && f.sec) || {};
    if (sec.column) dm.colProfile = sec.column; else notes.push(BP.tt('פרופיל עמוד לא נקרא — נשאר הקיים', 'ไม่พบโปรไฟล์เสา', 'لم يُقرأ مقطع العمود'));
    if (sec.beam) dm.rafterProfile = sec.beam; else notes.push(BP.tt('פרופיל קורה לא נקרא — נשאר הקיים', 'ไม่พบโปรไฟล์คาน', 'لم يُقرأ مقطع الرافدة'));
    if (sec.purlin) dm.purlinProfile = sec.purlin;
    if (f && f.purlinSp > 0) dm.purlinSp = f.purlinSp;
    // the scan says nothing about cladding: an open canopy until set
    dm.walls = !!base.walls; dm.wallMode = base.wallMode || 'open'; dm.roofClad = base.roofClad || 'iskurit';
    notes.push(BP.tt('חיפוי לא נקרא מהתוכנית — אפשר לשנות בלשונית השלד', 'วัสดุปิดผิวไม่ได้อ่าน', 'التغطية لم تُقرأ'));
    if (dm.span > 40 || dm.length > 120 || dm.eaves > 15 || dm.span < 2) notes.push('\u26a0\ufe0f ' + BP.tt('מידה חריגה — בדוק את קריאת התוכנית', 'ขนาดผิดปกติ', 'قياس غير معتاد'));
    return { ok: true, dims: dm, notes: notes };
  };
  BP._toModel = null;
  function toModelPanel(p) {
    var id = p.id, models = p.models || [];
    if (!models.length) return '';
    var st = BP._toModel && BP._toModel.pid === id ? BP._toModel : null;
    var h = '<div style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(0,0,0,.08);">';
    if (!st) {
      h += '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:.8rem;">\ud83d\udce6 ' +
        BP.tt('הפוך את השלד מהתוכנית למודל שלנו:', 'ทำเป็นโมเดลของเรา:', 'حوّل الهيكل إلى نموذجنا:') +
        models.map(function (m) {
          return '<button class="bp-btn ghost" style="padding:4px 10px;font-size:.76rem;" onclick="BuildPlan.toModelStart(' + id + ',\'' + BP.esc(m.id) + '\')">' +
            BP.esc(String(m.name || '').replace(/\.[a-z0-9]{2,4}$/i, '').slice(0, 30) || BP.tt('מודל', 'โมเดล', 'نموذج')) + '</button>';
        }).join('') + '</div>';
      return h + '</div>';
    }
    var m = models.filter(function (x) { return x.id === st.mid; })[0];
    var r = m ? BP.frameToDims(m.frame, p.dims) : { ok: false, notes: [] };
    var row = function (k, label, unit) {
      return r.dims[k] == null ? '' : '<div class="bp-read"><span>' + label + '</span><b>' + BP.esc(r.dims[k]) + (unit ? ' ' + unit : '') + '</b></div>';
    };
    h += '<div class="bp-lbl">\ud83d\udce6 ' + BP.tt('מודל חדש מהתוכנית', 'โมเดลใหม่จากแบบ', 'نموذج جديد من المخطط') + (m ? ' \u00b7 ' + BP.esc(m.name) : '') + '</div>';
    if (!r.ok) {
      h += '<div style="font-size:.8rem;color:#c62828;">' + r.notes.map(BP.esc).join('<br>') + '</div>' +
        '<button class="bp-btn ghost" style="margin-top:6px;" onclick="BuildPlan.toModelCancel(' + id + ')">' + BP.tt('סגור', 'ปิด', 'إغلاق') + '</button>';
      return h + '</div>';
    }
    h += row('span', BP.tt('מפתח', 'ช่วงกว้าง', 'البحر'), 'm') + row('length', BP.tt('אורך', 'ความยาว', 'الطول'), 'm') +
      row('bay', BP.tt('מרווח מסגרות', 'ระยะโครง', 'تباعد الإطارات'), 'm') + row('eaves', BP.tt('גובה עמודים', 'ความสูงเสา', 'ارتفاع الأعمدة'), 'm') +
      '<div class="bp-read"><span>' + BP.tt('גג', 'หลังคา', 'السقف') + '</span><b>' + (r.dims.roofType === 'mono' ? BP.tt('חד-שיפועי', 'ลาดเดียว', 'ميل واحد') : BP.tt('דו-שיפועי', 'จั่ว', 'جملوني')) +
        ' \u00b7 ' + r.dims.pitch + '\u00b0</b></div>' +
      row('colProfile', BP.tt('עמודים', 'เสา', 'الأعمدة')) + row('rafterProfile', BP.tt('קורות', 'คาน', 'الروافد')) +
      row('purlinProfile', BP.tt('מרישים', 'แป', 'المرايش')) + row('purlinSp', BP.tt('מרווח מרישים', 'ระยะแป', 'تباعد المرايش'), 'm') +
      (r.notes.length ? '<div style="font-size:.75rem;color:var(--text-muted,#888);margin-top:6px;line-height:1.6;">' + r.notes.map(function (x) { return '\u2022 ' + BP.esc(x); }).join('<br>') + '</div>' : '') +
      '<div class="bp-grid" style="margin-top:8px;"><div><div class="bp-lbl">' + BP.tt('שם המודל', 'ชื่อโมเดล', 'اسم النموذج') + '</div>' +
        '<input class="bp-in" id="bpToModelName" value="' + BP.esc(p.name || '') + '"></div></div>' +
      '<label style="display:flex;gap:6px;align-items:center;font-size:.8rem;margin-top:8px;"><input type="checkbox" id="bpToModelSwitch"> ' +
        BP.tt('העבר גם את הפרויקט הזה לניהול כמודל פרמטרי (התוכנית נשמרת ואפשר לחזור אליה)', 'สลับโครงการนี้เป็นโมเดล', 'حوّل هذا المشروع أيضاً إلى نموذج') + '</label>' +
      '<div style="display:flex;gap:6px;margin-top:8px;">' +
        '<button class="bp-btn" onclick="BuildPlan.toModelSave(' + id + ')">\ud83d\udce6 ' + BP.tt('הוסף לרשימת המודלים שלנו', 'เพิ่มในโมเดลของเรา', 'أضف إلى نماذجنا') + '</button>' +
        '<button class="bp-btn ghost" onclick="BuildPlan.toModelCancel(' + id + ')">' + BP.tt('ביטול', 'ยกเลิก', 'إلغاء') + '</button>' +
      '</div>';
    return h + '</div>';
  }
  BP.toModelStart = function toModelStart(id, mid) { BP._toModel = { pid: id, mid: String(mid) }; BP.open(id); };
  BP.toModelCancel = function toModelCancel(id) { BP._toModel = null; BP.open(id); };
  BP.toModelSave = function toModelSave(id) {
    var p = BP.projById(id), st = BP._toModel;
    if (!p || !st || st.pid !== id) return;
    var m = (p.models || []).filter(function (x) { return x.id === st.mid; })[0];
    var r = m ? BP.frameToDims(m.frame, p.dims) : null;
    if (!r || !r.ok) return;
    var nameEl = document.getElementById('bpToModelName'), swEl = document.getElementById('bpToModelSwitch');
    var name = (nameEl && String(nameEl.value).trim()) || p.name || BP.tt('מודל מתוכנית', 'โมเดลจากแบบ', 'نموذج من مخطط');
    var rawM = { id: 'm' + Date.now().toString(36), name: name, from: (p.name || '') + ' \u00b7 ' + (m.name || ''), createdAt: Date.now(), dims: r.dims };
    if (window.Own) Own.stamp(rawM);
    var mm = BP.normMyModels([rawM])[0];
    BP.P.myModels = (BP.P.myModels || []).concat([mm]);
    if (swEl && swEl.checked) {
      Object.keys(mm.dims).forEach(function (k) { p.dims[k] = mm.dims[k]; });
      p.dims._model = 'my:' + mm.id;
      p.source = 'preset';
      p.hasStruct = true;
      // the slab chosen for the plan project carries over to the model's own
      if (p.planSlab) p.hasSlab = true;
      BP._tab = 'design';
    }
    BP._toModel = null;
    BP.saveP();
    BP.toast('\u2705 ' + BP.tt('נוסף לרשימת המודלים שלנו', 'เพิ่มแล้ว', 'أُضيف إلى نماذجنا') + ': ' + name);
    BP.open(id);
  };
  BP.delMyModel = function delMyModel(mid) {
    var mObj = (BP.P.myModels || []).filter(function (m) { return m.id === mid; })[0];
    if (mObj && window.Own && !Own.canEdit(mObj)) return Own.denied();
    if (!window.confirm(BP.tt('למחוק את המודל מהרשימה? פרויקטים שכבר נבנו ממנו לא ישתנו.', 'ลบโมเดล?', 'حذف النموذج؟'))) return;
    BP.P.myModels = (BP.P.myModels || []).filter(function (m) { return m.id !== mid; });
    BP.saveP();
    BP.render();
  };

  // A slab under a frame that came from a scanned plan: the same settings
  // our own models use (thickness, waste, reinforcement), with the area
  // taken from the map polygon, else the scanned model's outline, else typed.
  function planSlabPanel(p) {
    var id = p.id, d = p.dims, e = BP.planExtent(p), a = BP.slabArea(p);
    var srcTxt = p.footprintArea > 0 ? '\ud83d\uddfa ' + BP.tt('מהמצולע במפה', 'จากแผนที่', 'من المضلع على الخريطة')
      : d.slabArea > 0 ? '\u270e ' + BP.tt('שטח שהוקלד', 'พิมพ์เอง', 'مساحة مدخلة')
      : e ? '\ud83d\udcd0 ' + BP.tt('מגבולות המודל מהתוכנית', 'จากขอบแบบ', 'من حدود النموذج') + ' (' + BP.n1(e.L) + '\u00d7' + BP.n1(e.W) + ')'
      : BP.tt('ברירת מחדל — הקלד שטח או סמן במפה', 'ค่าเริ่มต้น', 'افتراضي — أدخل المساحة');
    var num = function (key, label, val, step) {
      return '<div><div class="bp-lbl">' + label + '</div><input class="bp-in" type="number" step="' + step + '" value="' + val + '" ' +
        'onchange="BuildPlan._dim(' + id + ',\'' + key + '\',this.value)"></div>';
    };
    return '<div style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(0,0,0,.08);">' +
      '<div class="bp-lbl">\ud83e\uddf1 ' +
        (d.surface === 'asphalt' ? BP.tt('משטח אספלט', 'พื้นแอสฟัลต์', 'سطح أسفلت') + ' \u00b7 <b>' + BP.n1(a) + ' \u05de"\u05e8</b> \u00b7 ' + BP.n2(a * d.baseTh) + ' \u05de"\u05e7 ' + BP.tt('מצע', 'ชั้นรอง', 'طبقة')
         : d.surface === 'base' ? BP.tt('מצע מהודק', 'ชั้นรองบดอัด', 'طبقة مدكوكة') + ' \u00b7 <b>' + BP.n1(a) + ' \u05de"\u05e8</b> \u00b7 ' + BP.n2(a * d.baseTh) + ' \u05de"\u05e7'
         : BP.tt('משטח בטון', 'พื้นคอนกรีต', 'سطح خرساني') + ' \u00b7 <b>' + BP.n1(a) + ' \u05de"\u05e8</b> \u00b7 ' + BP.n2(a * d.slabTh) + ' \u05de"\u05e7') +
        ' <span style="opacity:.7;">\u00b7 ' + srcTxt + '</span></div>' +
      '<div class="bp-grid" style="margin-top:6px;">' +
        surfaceSel(id, d) +
        num('slabArea', BP.tt('שטח (מ"ר, 0 = אוטומטי)', 'พื้นที่ (0=อัตโนมัติ)', 'المساحة (0 = تلقائي)'), d.slabArea || 0, 1) +
        (d.surface === 'asphalt' ? num('slabTh', BP.tt('עובי אספלט (מ\')', 'หนาแอสฟัลต์', 'سماكة الأسفلت'), d.slabTh, 0.01) : '') +
        (d.surface === 'asphalt' || d.surface === 'base' ? num('baseTh', BP.tt('עובי מצע (מ\')', 'หนาชั้นรอง', 'سماكة الطبقة'), d.baseTh, 0.05)
          : num('slabTh', BP.tt('עובי (מ\')', 'หนา', 'السماكة'), d.slabTh, 0.01)) +
        num('waste', BP.tt('פחת %', 'เผื่อ %', 'هدر %'), d.waste, 1) +
      '</div>' +
      (d.surface === 'asphalt' || d.surface === 'base' ? '' : rebarFields(d.rebar, BP._rebarBind(id), { slab: true })) +
    '</div>';
  }

  function rebarFields(r, setter, opt) {
    opt = opt || {};
    r = (typeof Rebar !== 'undefined') ? Rebar.norm(r) : (r || {});
    return '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:6px;font-size:.8rem;">' +
        '<label><input type="checkbox"' + (r.show ? ' checked' : '') +
          ' onchange="' + setter + '(\'show\',this.checked)"> ' +
          BP.tt('הצג זיון באיור', 'แสดงเหล็กเสริมในภาพ', 'إظهار التسليح في الرسم') + '</label>' +
        '<label><input type="checkbox"' + (r.mat ? ' checked' : '') +
          ' onchange="' + setter + '(\'mat\',this.checked)"> ' +
          BP.tt('מרבד תחתון', 'ตะแกรงล่าง', 'شبكة سفلية') + '</label>' +
      '</div>' +
      '<div class="bp-grid" style="margin-top:8px;">' +
        rebarCtl(setter, 'mainN', BP.tt('מוטות ראשיים', 'เหล็กหลัก', 'قضبان رئيسية'), r.mainN, 2, 12, 1) +
        diamSel(setter, 'mainD', BP.tt('קוטר ראשי', 'ขนาดเหล็กหลัก', 'قطر رئيسي'), r.mainD) +
        diamSel(setter, 'stirD', BP.tt('קוטר חישוק', 'ขนาดปลอก', 'قطر الأسورة'), r.stirD) +
        rebarCtl(setter, 'stirSp', BP.tt('מרווח חישוקים (ס"מ)', 'ระยะปลอก', 'تباعد الأساور'), r.stirSp, 5, 40, 1) +
        rebarCtl(setter, 'cover', BP.tt('כיסוי בטון (ס"מ)', 'ระยะหุ้ม', 'الغطاء'), r.cover, 2.5, 10, 0.5) +
        (r.mat ? diamSel(setter, 'matD', BP.tt('קוטר מרבד', 'ขนาดตะแกรง', 'قطر الشبكة'), r.matD) : '') +
        (r.mat ? rebarCtl(setter, 'matSp', BP.tt('מרווח מרבד (ס"מ)', 'ระยะตะแกรง', 'تباعد الشبكة'), r.matSp, 10, 30, 1) : '') +
      '</div>' +
      (opt.slab
        ? '<div class="bp-grid" style="margin-top:8px;">' +
            '<div><div class="bp-lbl">' + BP.tt('רשת במשטח', 'ตะแกรงพื้น', 'شبكة السطح') + '</div>' +
              '<select class="bp-in" onchange="' + setter + '(\'slabMesh\',this.value)">' +
                '<option value="Q188"' + (r.slabMesh === 'Q188' ? ' selected' : '') + '>' +
                  BP.tt('יריעות Q188', 'แผ่น Q188', 'ألواح Q188') + '</option>' +
                '<option value="deformed"' + (r.slabMesh === 'deformed' ? ' selected' : '') + '>' +
                  BP.tt('רשת ברזל מצולע', 'ตะแกรงข้ออ้อย', 'شبكة حديد مضلع') + '</option>' +
                '<option value="none"' + (r.slabMesh === 'none' ? ' selected' : '') + '>' +
                  BP.tt('ללא', 'ไม่มี', 'بدون') + '</option></select></div>' +
            (r.slabMesh === 'deformed'
              ? diamSel(setter, 'meshD', BP.tt('קוטר רשת', 'ขนาดตะแกรง', 'قطر الشبكة'), r.meshD) +
                rebarCtl(setter, 'meshSp', BP.tt('מרווח רשת (ס"מ)', 'ระยะตะแกรง', 'تباعد الشبكة'), r.meshSp, 10, 30, 1)
              : '') +
          '</div>'
        : '') +
      ((typeof Rebar !== 'undefined')
        ? '<div class="bp-read" style="margin-top:8px;"><span>' +
            BP.tt('כלוב', 'กรง', 'قفص') + '</span><b>' + BP.esc(Rebar.cageLabel(r)) + '</b></div>'
        : '');
  }

  function rebarPanel(p) {
    if (typeof Rebar === 'undefined') return '';
    var id = p.id, d = p.dims;
    var det = BP.rebarSvg ? BP.rebarSvg(p) : '';
    return '<div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--panel-border,rgba(255,255,255,.12));">' +
      '<div class="bp-lbl">' + BP.tt('זיון ורשתות', 'เหล็กเสริมและตะแกรง', 'التسليح والشبكات') + '</div>' +
      rebarFields(d.rebar, BP._rebarBind(id), { slab: true }) +
      (det ? '<div class="bp-draw" style="margin-top:8px;">' + det + '</div>' : '') +
    '</div>';
  }

  // The onchange strings above name a per-project function so the id does
  // not have to be threaded through every one of them. Registered lazily,
  // once per project, when the panel is built.
  BP._rebar = function _rebar(id, k, v) {
    var p = BP.projById(id);
    if (!p) return;
    var cur = (p.dims.rebar && typeof p.dims.rebar === 'object')
      ? JSON.parse(JSON.stringify(p.dims.rebar)) : {};
    cur[k] = (k === 'show' || k === 'mat') ? !!v
           : (k === 'slabMesh') ? String(v) : (Number(v) || 0);
    p.dims.rebar = (typeof Rebar !== 'undefined') ? Rebar.norm(cur) : cur;
    BP.saveP();
    if (BP._v3d) { try { BP._v3d.update(BP.model3d(p)); } catch (e) {} }
    BP.open(id);
  };
  BP._rebarBind = function _rebarBind(id) {
    var nm = '_rebar_' + id;
    if (!BuildPlan[nm]) {
      BuildPlan[nm] = function (k, v) { BP._rebar(id, k, v); };
    }
    return 'BuildPlan.' + nm;
  };

  // ── free sketch ──────────────────────────────────────────────────────
  // The parametric model covers rectangular portal frames. Everything else
  // an orchard actually builds — an L-shaped canopy, a bund wall, a ramp
  // with a turn — needs a drawing surface, and this is it.
  // ── gates ────────────────────────────────────────────────────────────
  function gatesTab(p) {
    var id = p.id;
    if (typeof Gates === 'undefined') return '<div class="bp-empty">Gates module not loaded</div>';
    if (!(p.gates || []).length) {
      return '<div class="bp-card"><div class="bp-empty">' +
        BP.tt('אין שערים בפרויקט. שער נכנס לאותו כתב כמויות כמו שאר העבודה.',
           'ยังไม่มีประตู', 'لا توجد بوابات') + '</div>' +
        '<button class="bp-btn" onclick="BuildPlan.addGate(' + id + ')">\u2795 ' +
          BP.tt('הוסף שער', 'เพิ่มประตู', 'إضافة بوابة') + '</button></div>';
    }
    var h = '';
    p.gates.forEach(function (g, i) {
      var sum = Gates.summary(g);
      var rows = Gates.takeoff(g);
      var tSel = Gates.TYPES.map(function (t) {
        return '<option value="' + t + '"' + (g.type === t ? ' selected' : '') + '>' +
          BP.esc(Gates.typeLabel(t)) + '</option>';
      }).join('');
      var mode = _gView[i] || '2d';
      // Three ways to look at the same gate. The elevation is what a client
      // signs; the section is what a welder needs, because it is the only
      // one that shows which way a horn actually points; the 3D view is
      // what answers "what will it look like from the road", with the same
      // orbit, pan, zoom and tap-to-identify the shed has.
      var viewBar = '<div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:6px;">' +
        [['2d', '\ud83d\udcd0', BP.tt('חזית', 'ด้านหน้า', 'واجهة')],
         ['sec', '\u2702', BP.tt('חתך ופרט', 'ภาคตัด', 'مقطع')],
         ['3d', '\ud83e\uddca', BP.tt('תלת-מימד', '3 มิติ', 'ثلاثي الأبعاد')]].map(function (v) {
          return '<button class="bp-btn ' + (mode === v[0] ? 'on' : 'ghost') +
            '" style="padding:5px 9px;font-size:.72rem;" onclick="BuildPlan.gateView(' + id + ',' +
            i + ',\'' + v[0] + '\')">' + v[1] + ' ' + v[2] + '</button>';
        }).join('') + '</div>';

      var drawHost = (mode === '3d')
        ? '<div id="gView' + i + '" style="height:min(46vh,420px);border-radius:12px;' +
            'overflow:hidden;background:radial-gradient(circle at 50% 30%,' +
            'rgba(255,255,255,.06),rgba(0,0,0,.25));"></div>' +
          '<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px;">' +
            [['(-0.62,0.42)', '\u2934', BP.tt('איזומטרי', 'ไอโซ', 'أيزومتري')],
             ['(0,0.02)', '\u25ad', BP.tt('חזית', 'ด้านหน้า', 'واجهة')],
             ['(1.5708,0.02)', '\u25b1', BP.tt('צד', 'ด้านข้าง', 'جانب')],
             ['(0,1.35)', '\u2b1c', BP.tt('מבט על', 'ด้านบน', 'علوي')]].map(function (v) {
              return '<button class="bp-btn ghost" style="padding:5px 9px;font-size:.72rem;" ' +
                'onclick="BuildPlan.gate3dView(' + i + ',' + v[0].slice(1, -1) + ')">' +
                v[1] + ' ' + v[2] + '</button>';
            }).join('') +
            '<button class="bp-btn ghost" style="padding:5px 9px;font-size:.72rem;" ' +
              'onclick="BuildPlan.gate3dReset(' + i + ')">\u21ba ' +
              BP.tt('איפוס', 'รีเซ็ต', 'إعادة') + '</button>' +
          '</div>' +
          '<div style="font-size:.72rem;color:var(--text-muted,#888);margin-top:5px;">' +
            BP.tt('גרירה = סיבוב \u00b7 Shift+גרירה = הזזה \u00b7 גלגלת = זום \u00b7 לחיצה = בחירה',
               'ลาก=หมุน Shift=เลื่อน ล้อ=ซูม แตะ=เลือก',
               'سحب=تدوير \u00b7 Shift=تحريك \u00b7 عجلة=تكبير \u00b7 نقر=تحديد') + '</div>'
        : (mode === 'sec')
        ? '<div id="gDraw' + i + '">' + Gates.detailSvg(g) + '</div>'
        : '<div id="gDraw' + i + '">' + Gates.svg(g) + '</div>';

      h += '<div class="bp-split" style="margin-bottom:14px;">' +
        '<div class="bp-stick"><div class="bp-card">' +
          viewBar + drawHost +
          // The answer lands here rather than as a label on the drawing:
          // a gate is 640x340 of mostly thin lines and a floating tag over
          // it covers the very member it is describing.
          '<div style="display:flex;align-items:center;gap:6px;min-height:20px;margin-top:6px;' +
            'font-size:.76rem;font-weight:700;">' +
            '<span style="opacity:.55;font-weight:600;">\ud83d\udc46</span>' +
            '<span id="gSel' + i + '" style="flex:1;"></span></div>' +
          '<div id="gLeg' + i + '" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;"></div>' +
        '</div>' +
          '<div class="bp-card">' +
            rows.slice(0, 6).map(function (r) {
              return '<div class="bp-read"><span>' + BP.esc(BP.dsp(r.name)) + '</span><b>' +
                BP.n1(r.qty) + ' ' + BP.esc(BP.dsp(r.unit)) + '</b></div>';
            }).join('') +
            (rows.length > 6 ? '<div style="font-size:.74rem;color:var(--text-muted,#888);">+' +
              (rows.length - 6) + ' ' + BP.tt('שורות נוספות', 'รายการเพิ่ม', 'بنود إضافية') + '</div>' : '') +
          '</div>' +
          gateChecks(g, id, i) +
        '</div>' +
        '<div class="bp-pane">' +
          '<div class="bp-card">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
              '<input class="bp-in" style="flex:1;" value="' + BP.esc(g.name) + '" placeholder="' +
                BP.tt('שם השער', 'ชื่อประตู', 'اسم البوابة') + '" ' +
                'onchange="BuildPlan.setGate(' + id + ',' + i + ',\'name\',this.value)">' +
              '<button class="bp-btn warn" style="padding:5px 10px;" ' +
                'onclick="BuildPlan.delGate(' + id + ',' + i + ')">\ud83d\uddd1</button></div>' +
            '<div class="bp-lbl" style="margin-top:8px;">' + BP.tt('סוג', 'ชนิด', 'النوع') + '</div>' +
            '<select class="bp-in" onchange="BuildPlan.setGate(' + id + ',' + i + ',\'type\',this.value)">' +
              tSel + '</select>' +
            '<div class="bp-grid" style="margin-top:8px;">' +
              gctl(id, i, 'width',  BP.tt('רוחב אור (מ\')', 'ความกว้าง', 'العرض'), g.width, 1, 12, 0.1) +
              gctl(id, i, 'height', BP.tt('גובה (מ\')', 'ความสูง', 'الارتفاع'), g.height, 1, 4, 0.1) +
              gctl(id, i, 'postDepth', BP.tt('עומק יסוד (מ\')', 'ลึกฐาน', 'عمق الأساس'), g.postDepth, 0.4, 2, 0.1) +
              gctl(id, i, 'postSize', BP.tt('צלע יסוד (מ\')', 'ด้านฐาน', 'ضلع الأساس'), g.postSize, 0.2, 1, 0.05) +
              gctl(id, i, 'infillRows', BP.tt('קורות ביניים', 'คานกลาง', 'عوارض وسطية'), g.infillRows, 0, 4, 1) +
            '</div>' +
            '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:.8rem;">' +
              '<label><input type="checkbox"' + (g.bracing ? ' checked' : '') +
                ' onchange="BuildPlan.setGate(' + id + ',' + i + ',\'bracing\',this.checked)"> ' +
                BP.tt('אלכסון ייצוב', 'ค้ำยัน', 'دعامة') + '</label>' +
              '<label><input type="checkbox"' + (g.motor ? ' checked' : '') +
                ' onchange="BuildPlan.setGate(' + id + ',' + i + ',\'motor\',this.checked)"> ' +
                BP.tt('מנוע חשמלי', 'มอเตอร์', 'محرك') + '</label>' +
              '<label><input type="checkbox"' + (g.horns ? ' checked' : '') +
                ' onchange="BuildPlan.setGate(' + id + ',' + i + ',\'horns\',this.checked)"> ' +
                BP.tt('קרניים מעל העמודים', 'แขนเอียงบนเสา', 'أذرع فوق الأعمدة') + '</label>' +
            '</div>' +
            // ── קרניים ──
            // The arm's reach over the approach is shown as a derived
            // number, because that is the one that decides whether it
            // overhangs a road — nobody thinks in "0.5 m at 30 degrees".
            (g.horns
              ? '<div class="bp-grid" style="margin-top:8px;">' +
                  gctl(id, i, 'hornLen', BP.tt('אורך קרן (מ\')', 'ยาวแขน', 'طول الذراع'), g.hornLen, 0.2, 1.5, 0.05) +
                  gctl(id, i, 'hornAngle', BP.tt('זווית מהאנך (\u00b0)', 'มุมจากแนวดิ่ง', 'الزاوية عن العمودي'), g.hornAngle, 10, 75, 5) +
                  '<div><div class="bp-lbl">' + BP.tt('כיוון הטיה', 'ทิศเอียง', 'اتجاه الميل') + '</div>' +
                    '<select class="bp-in" onchange="BuildPlan.setGate(' + id + ',' + i + ',\'hornDir\',this.value)">' +
                      '<option value="out"' + (g.hornDir !== 'in' ? ' selected' : '') + '>' +
                        BP.tt('כלפי הכניסה', 'ออกด้านนอก', 'نحو المدخل') + '</option>' +
                      '<option value="in"' + (g.hornDir === 'in' ? ' selected' : '') + '>' +
                        BP.tt('פנימה', 'เข้าด้านใน', 'للداخل') + '</option></select></div>' +
                '</div>' +
                '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:6px;font-size:.8rem;">' +
                  '<label><input type="checkbox"' + (g.hornMesh ? ' checked' : '') +
                    ' onchange="BuildPlan.setGate(' + id + ',' + i + ',\'hornMesh\',this.checked)"> ' +
                    BP.tt('רשת על הקרניים', 'ตะแกรงบนแขน', 'شبك على الأذرع') + '</label>' +
                '</div>' +
                '<div class="bp-read" style="margin-top:6px;"><span>' +
                  BP.tt('בליטה מעל הכניסה', 'ระยะยื่น', 'الامتداد') + '</span><b>' +
                  BP.n1(sum.hornProj) + ' m \u00b7 ' +
                  BP.tt('גובה כולל', 'สูงรวม', 'الارتفاع الكلي') + ' ' + BP.n1(sum.topZ) + ' m</b></div>'
              : '') +
            '<div class="bp-grid" style="margin-top:8px;">' +
              '<div><div class="bp-lbl">' + BP.tt('פרופיל מסגרת', 'โปรไฟล์กรอบ', 'مقطع الإطار') + '</div>' +
                gprof(id, i, 'frame', g.frame) + '</div>' +
              '<div><div class="bp-lbl">' + BP.tt('פרופיל עמוד', 'โปรไฟล์เสา', 'مقطع العمود') + '</div>' +
                gprof(id, i, 'post', g.post) + '</div>' +
            '</div>' +
            '<div class="bp-read" style="margin-top:8px;"><span>' +
              BP.tt('שטח כנף', 'พื้นที่บาน', 'مساحة المصراع') + '</span><b>' + BP.n1(sum.area) + ' \u05de"\u05e8</b></div>' +
            (sum.swingRadius ? '<div class="bp-read"><span>' +
              BP.tt('רדיוס פתיחה נדרש', 'รัศมีเปิด', 'نصف قطر الفتح') + '</span><b>' +
              BP.n1(sum.swingRadius) + ' m</b></div>' : '') +
            (sum.tail ? '<div class="bp-read"><span>' +
              BP.tt('זנב משקל נגדי', 'หางถ่วง', 'ذيل الموازنة') + '</span><b>' + BP.n1(sum.tail) + ' m</b></div>' : '') +
          '</div>' +
          // Reinforcement in the post foundations, per gate. A gate on rock
          // and a gate in wadi fill do not get the same cage, and the quote
          // line "בטון לביסוס עמודים וברזל זיוון" was typed by hand because
          // there was nowhere to say which one this is.
          ((typeof Rebar !== 'undefined')
            ? '<div class="bp-card">' +
                '<div class="bp-lbl">' +
                  BP.tt('זיון יסודות העמודים', 'เหล็กเสริมฐานเสา', 'تسليح أساسات الأعمدة') + '</div>' +
                rebarFields(g.rebar, BP._gateRebarBind(id, i), { slab: false }) +
              '</div>'
            : '') +
        '</div></div>';
    });
    h += '<button class="bp-btn" onclick="BuildPlan.addGate(' + id + ')">\u2795 ' +
      BP.tt('הוסף שער', 'เพิ่มประตู', 'إضافة بوابة') + '</button>';
    return h;
  }

  function gctl(id, i, key, label, val, min, max, step) {
    return '<div><div class="bp-lbl">' + label + ' <b style="color:var(--accent,#ff9f43);">' +
        val + '</b></div>' +
      '<input class="bp-rng" type="range" min="' + min + '" max="' + max + '" step="' + step +
        '" value="' + val + '" onchange="BuildPlan.setGate(' + id + ',' + i + ',\'' + key + '\',this.value)">' +
      '<input class="bp-in" type="number" step="' + step + '" value="' + val + '" ' +
        'onchange="BuildPlan.setGate(' + id + ',' + i + ',\'' + key + '\',this.value)"></div>';
  }
  function gprof(id, i, key, cur) {
    var o = '';
    (BP.C.profiles || []).filter(function (x) {
      return x.group === 'פרופיל מלבני' || x.group === 'פרופיל מרובע' || x.group === 'עמודים / קורות';
    }).forEach(function (x) {
      o += '<option value="' + BP.esc(x.name) + '"' + (x.name === cur ? ' selected' : '') + '>' +
        BP.esc(x.name) + '</option>';
    });
    if (!o) o = '<option>' + BP.esc(cur) + '</option>';
    return '<select class="bp-in" onchange="BuildPlan.setGate(' + id + ',' + i + ',\'' + key +
      '\',this.value)">' + o + '</select>';
  }

  // One entry point for "this job also includes…". Each branch lands the
  // user on the tab where the thing it just added is edited, because adding
  // a component and then having to find it is how the gates tab went
  // unnoticed in the first place.
  BP.addComp = function addComp(id, what) {
    if (!what) return;
    var p = BP.projById(id);
    if (!p) return;
    if (what === 'struct')      { p.hasStruct = true;  BP._tab = 'design'; }
    else if (what === 'slab' && p.source === 'plan') { p.planSlab = true; }
    else if (what === 'slab')   { p.hasSlab = true;    BP._tab = 'design'; }
    else if (what === 'gate')   { BP._tab = 'gates';   BP.addGate(id); return; }
    else if (what === 'living') { BP._tab = 'living';  BP.addLiving(id); return; }
    else return;
    BP.saveP(); BP.open(id);
  };

  BP.addGate = function addGate(id) {
    var p = BP.projById(id);
    if (!p || typeof Gates === 'undefined') return;
    p.gates.push(Gates.norm({ name: BP.tt('שער', 'ประตู', 'بوابة') + ' ' + (p.gates.length + 1) }));
    _gateReset();
    BP.saveP(); BP.open(id);
  };
  BP.delGate = function delGate(id, i) {
    var p = BP.projById(id);
    if (!p) return;
    p.gates.splice(i, 1);
    // Index 2 is now a different gate; a retained camera or view mode would
    // belong to the one that was deleted.
    _gateReset();
    BP.saveP(); BP.open(id);
  };
  var BOOLG = { bracing: 1, motor: 1, horns: 1, hornMesh: 1 };
  var TEXTG = { name: 1, type: 1, frame: 1, post: 1, mesh: 1, notes: 1, hornDir: 1 };
  BP.setGate = function setGate(id, i, k, v) {
    var p = BP.projById(id);
    if (!p || !p.gates[i]) return;
    p.gates[i][k] = BOOLG[k] ? !!v : TEXTG[k] ? String(v) : (Number(v) || 0);
    p.gates[i] = Gates.norm(p.gates[i]);
    BP.saveP();
    // With the 3D view open, rebuild the geometry in place and leave the
    // sheet alone: a repaint would drop the canvas and the camera with it.
    // Booleans and the type change which controls exist, so those repaint.
    if (_g3d[i] && !BOOLG[k] && k !== 'type' && Gates.model3d) {
      var m3 = Gates.model3d(p.gates[i]);
      if (m3) { _g3d[i].update(m3); return; }
    }
    BP.open(id);
  };

  // ── accommodation ────────────────────────────────────────────────────
  function livingTab(p) {
    var id = p.id;
    if (typeof LivingUnit === 'undefined') return '<div class="bp-empty">LivingUnit not loaded</div>';
    if (!p.living || !p.living.people) {
      return '<div class="bp-card"><div class="bp-empty">' +
        BP.tt('אין מתחם מגורים בפרויקט. הזן מספר אנשים והתוכנית תיגזר מזה.',
           'ยังไม่มีที่พัก', 'لا يوجد سكن') + '</div>' +
        '<button class="bp-btn" onclick="BuildPlan.addLiving(' + id + ')">\u2795 ' +
          BP.tt('הוסף מתחם מגורים', 'เพิ่มที่พัก', 'إضافة سكن') + '</button></div>';
    }
    var u = p.living, pr = LivingUnit.program(u);
    var hasEdit = typeof LivingEdit !== 'undefined';
    var fixedDims = u.dimMode === 'fixed';
    var num = function (key, label, val, step, min) {
      return '<div><div class="bp-lbl">' + label + '</div>' +
        '<input class="bp-in" type="number" step="' + step + '" min="' + (min || 0) + '" value="' + val + '" ' +
          'onchange="BuildPlan.setLiving(' + id + ',\'' + key + '\',this.value)"></div>';
    };
    var site = u.site || { dx: 0, dy: 0, rot: 0 };
    var dimsAcc = '<details class="bp-acc" open><summary>\ud83d\udccf ' + BP.tt('מידות המבנה', 'ขนาดอาคาร', 'أبعاد المبنى') +
      '</summary><div>' +
      '<select class="bp-in" onchange="BuildPlan.setLiving(' + id + ',\'dimMode\',this.value)">' +
        '<option value="auto"' + (!fixedDims ? ' selected' : '') + '>' +
          BP.tt('לפי מספר האנשים', 'ตามจำนวนคน', 'حسب عدد الأشخاص') + '</option>' +
        '<option value="fixed"' + (fixedDims ? ' selected' : '') + '>' +
          BP.tt('אורך ורוחב שאני קובע', 'กำหนดความยาวและความกว้างเอง', 'طول وعرض أحددهما') + '</option></select>' +
      (fixedDims
        ? '<div class="bp-grid" style="margin-top:8px;">' +
            num('lenM', BP.tt('אורך (מ\')', 'ความยาว (ม.)', 'الطول (م)'), u.lenM, 0.1, 2) +
            num('widM', BP.tt('רוחב (מ\')', 'ความกว้าง (ม.)', 'العرض (م)'), u.widM, 0.1, 2) +
          '</div>' +
          (p.dims && p.dims.length > 0 && p.dims.span > 0 && hasEdit
            ? '<button class="bp-btn ghost" style="margin-top:8px;" onclick="LivingEdit.useStructDims(' + id + ')">\u2b07 ' +
              BP.tt('קח מידות מהמבנה', 'ใช้ขนาดจากโครงสร้าง', 'خذ أبعاد الهيكل') + ' (' + BP.n1(p.dims.length) + '\u00d7' + BP.n1(p.dims.span) + ')</button>'
            : '')
        : '<div class="bp-read" style="margin-top:8px;"><span>' + BP.tt('מחושב', 'คำนวณ', 'محسوب') + '</span><b>' +
            BP.n1(pr.length) + ' \u00d7 ' + BP.n1(pr.width) + ' m</b></div>') +
      '<div class="bp-read"><span>' + BP.tt('נדרש / זמין', 'ต้องการ / มี', 'مطلوب / متاح') + '</span><b style="color:' +
        (pr.total > pr.area * 1.001 ? '#e0a030' : 'inherit') + ';">' + BP.n1(pr.total) + ' / ' + BP.n1(pr.area) + ' \u05de"\u05e8</b></div>' +
      (hasEdit && u.layout
        ? '<button class="bp-btn ghost" style="margin-top:8px;" onclick="LivingEdit.replan(' + id + ')">\u21ba ' +
          BP.tt('בנה פריסה מחדש לפי האנשים', 'สร้างแผนใหม่', 'أعد بناء المخطط') + '</button>'
        : '') +
      '</div></details>';
    var lu = LivingUnit.norm(u);
    var sel = function (key, val, opts) {
      return '<select class="bp-in" onchange="BuildPlan.setLiving(' + id + ',\'' + key + '\',this.value)">' +
        opts.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === val ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
        '</select>';
    };
    var floorAcc = '<details class="bp-acc"><summary>\ud83e\uddf1 ' + BP.tt('רצפה וריצוף', 'พื้นและกระเบื้อง', 'الأرضية والتبليط') +
      '</summary><div>' +
      '<div class="bp-lbl">' + BP.tt('גמר רצפה (ברירת מחדל לכל החדרים)', 'พื้นเริ่มต้น', 'تشطيب الأرضية الافتراضي') + '</div>' +
      sel('floor', lu.floor, LivingUnit.FLOORS.map(function (f) { return [f, LivingUnit.floorLabel(f)]; })) +
      '<div style="font-size:.72rem;opacity:.7;margin-top:4px;">' +
        BP.tt('אפשר לשנות לכל חדר בנפרד: הקש על החדר בתוכנית \u2190 \u270e', 'เปลี่ยนรายห้องได้', 'يمكن التغيير لكل غرفة') + '</div>' +
      (LivingUnit.quantities(u).tiledFloor > 0
        ? '<div class="bp-lbl" style="margin-top:8px;">' + BP.tt('שיטת הנחת אריחים', 'วิธีปูกระเบื้อง', 'طريقة التبليط') + '</div>' +
          sel('tileMethod', lu.tileMethod, [['traditional', BP.tt('מסורתית: מצע שומשומית + מלט', 'แบบดั้งเดิม', 'تقليدية: طبقة + إسمنت')],
                                            ['adhesive', BP.tt('דבק על משטח מיושר', 'กาวบนพื้นเรียบ', 'غراء على سطح مستوٍ')]]) +
          (lu.tileMethod === 'traditional'
            ? '<div class="bp-grid" style="margin-top:8px;">' + num('bedCm', BP.tt('עובי מצע (ס"מ)', 'ความหนาชั้นรอง (ซม.)', 'سماكة الطبقة (سم)'), lu.bedCm, 0.5, 2) + '</div>'
            : '')
        : '') +
      '</div></details>';
    var lab = LivingUnit.labour(u);
    var labourAcc = '<details class="bp-acc"><summary>\u23f1 ' + BP.tt('שעות עבודה', 'ชั่วโมงทำงาน', 'ساعات العمل') +
      ' <span style="opacity:.7;font-weight:400;">\u00b7 ~' + lab.days + ' ' + BP.tt('ימים', 'วัน', 'أيام') + '</span></summary><div>' +
      '<div class="bp-grid">' +
        num('crew', BP.tt('עובדים בפרויקט', 'จำนวนคนงาน', 'عدد العمال'), lu.crew, 1, 1) +
        num('hoursDay', BP.tt('שעות ביום', 'ชั่วโมงต่อวัน', 'ساعات يومياً'), lu.hoursDay, 0.5, 4) +
      '</div>' +
      '<div class="bp-lbl" style="margin-top:8px;">' + BP.tt('קצב הצוות', 'ความเร็วทีม', 'وتيرة الفريق') + '</div>' +
      sel('pace', String(lu.pace), [['0.8', BP.tt('מנוסה ומהיר (\u00d70.8)', 'ชำนาญ (\u00d70.8)', 'متمرس (\u00d70.8)')],
                                    ['1', BP.tt('רגיל (\u00d71)', 'ปกติ (\u00d71)', 'عادي (\u00d71)')],
                                    ['1.3', BP.tt('חדש / לא מנוסה (\u00d71.3)', 'ใหม่ (\u00d71.3)', 'جديد (\u00d71.3)')]]) +
      '<div style="margin-top:10px;font-size:.78rem;line-height:1.55;">' +
        lab.stages.map(function (st) {
          return '<div style="display:flex;justify-content:space-between;font-weight:700;margin-top:6px;">' +
              '<span>' + BP.esc(st.stage) + '</span><span>' + Math.round(st.hours) + ' ' + BP.tt('ש"ע', 'ชม.', 'س') +
              ' \u00b7 ' + BP.n1(st.days) + ' ' + BP.tt('ימים', 'วัน', 'أيام') + '</span></div>' +
            st.rows.map(function (r) {
              return '<div style="display:flex;justify-content:space-between;opacity:.75;padding-inline-start:10px;">' +
                '<span>' + BP.esc(r.label) + ' \u00b7 ' + BP.n1(r.qty) + ' ' + BP.esc(r.unit) + '</span><span>' + Math.round(r.hours) + '</span></div>';
            }).join('');
        }).join('') +
        '<div style="display:flex;justify-content:space-between;opacity:.75;margin-top:6px;"><span>' +
          BP.tt('ניקיון, מסירה ובלתי צפוי (5%)', 'เก็บงานและส่งมอบ (5%)', 'تنظيف وتسليم (5%)') + '</span><span>' + Math.round(lab.extra) + '</span></div>' +
        '<div class="bp-read" style="margin-top:8px;"><span>' + BP.tt('סה"כ', 'รวม', 'المجموع') + '</span><b>' + lab.total + ' ' +
          BP.tt('שעות עבודה', 'ชั่วโมงทำงาน', 'ساعات عمل') + ' \u00b7 ~' + lab.days + ' ' + BP.tt('ימי עבודה ל-', 'วันสำหรับ ', 'أيام عمل لـ') +
          lu.crew + ' ' + BP.tt('עובדים', 'คนงาน', 'عمال') + '</b></div>' +
        '<div style="font-size:.7rem;opacity:.6;margin-top:4px;">' +
          BP.tt('הערכה לפי תפוקות מקובלות. מקצועות שאינם יכולים לעבוד במקביל יאריכו את משך הביצוע בפועל.',
                'ประมาณการตามอัตรามาตรฐาน', 'تقدير حسب معدلات الإنتاج المعتادة') + '</div>' +
      '</div></div></details>';
    var siteAcc = '<details class="bp-acc"><summary>\ud83e\udded ' + BP.tt('מיקום באתר וכיוון', 'ตำแหน่งและทิศทาง', 'الموقع والاتجاه') +
      '</summary><div>' +
      (hasEdit && !LivingEdit.hasSite(p)
        ? '<div style="font-size:.76rem;color:#e0a030;margin-bottom:6px;">\u26a0\ufe0f ' +
          BP.tt('הפרויקט עוד לא ממוקם על המפה — מקם אותו בלשונית האתר כדי לראות כיוונים, צפון ותצלום אוויר.',
                'ยังไม่ได้วางโครงการบนแผนที่', 'المشروع غير موضوع على الخريطة بعد') + '</div>'
        : '') +
      '<div class="bp-grid">' +
        num('site.dx', BP.tt('הזזה לאורך המבנה (מ\')', 'เลื่อนตามยาว (ม.)', 'إزاحة طولية (م)'), site.dx, 0.1, -999) +
        num('site.dy', BP.tt('הזזה לרוחב המבנה (מ\')', 'เลื่อนตามขวาง (ม.)', 'إزاحة عرضية (م)'), site.dy, 0.1, -999) +
      '</div>' +
      '<div class="bp-lbl" style="margin-top:8px;">' + BP.tt('סיבוב ביחס למבנה', 'หมุนเทียบกับโครงสร้าง', 'الدوران بالنسبة للهيكل') + '</div>' +
      '<select class="bp-in" onchange="BuildPlan.setLiving(' + id + ',\'site.rot\',this.value)">' +
        [0, 90, 180, 270].map(function (r) {
          return '<option value="' + r + '"' + ((site.rot || 0) === r ? ' selected' : '') + '>' + r + '\u00b0</option>';
        }).join('') + '</select>' +
      (hasEdit && LivingEdit.hasSite(p)
        ? '<button class="bp-btn ghost" style="margin-top:8px;" onclick="LivingEdit.showOnMap(' + id + ')">\ud83d\uddfa ' +
          BP.tt('הצג את התוכנית על המפה', 'แสดงแผนบนแผนที่', 'اعرض المخطط على الخريطة') + '</button>'
        : '') +
      '</div></details>';
    var lc = function (key, label, val, min, max, step) {
      return '<div><div class="bp-lbl">' + label + ' <b style="color:var(--accent,#ff9f43);">' +
          val + '</b></div>' +
        '<input class="bp-rng" type="range" min="' + min + '" max="' + max + '" step="' + step +
          '" value="' + val + '" onchange="BuildPlan.setLiving(' + id + ',\'' + key + '\',this.value)">' +
        '<input class="bp-in" type="number" step="' + step + '" value="' + val + '" ' +
          'onchange="BuildPlan.setLiving(' + id + ',\'' + key + '\',this.value)"></div>';
    };
    // the editor gets the tab's full width; programme and settings below it
    return '<div class="bp-card" id="lvHost" style="margin-bottom:12px;">' +
        LivingUnit.svg(u, { north: hasEdit ? LivingEdit.planNorth(p) : null }) + '</div>' +
      '<div class="bp-split">' +
      '<div class="bp-stick">' +
        '<div class="bp-card"><div class="bp-lbl">' + BP.tt('תוכנית שטחים', 'โปรแกรมพื้นที่', 'برنامج المساحات') +
          '</div>' +
          '<div class="bp-read"><span>' + BP.tt('חדרי שינה', 'ห้องนอน', 'غرف النوم') + '</span><b>' +
            pr.rooms + ' \u00d7 ' + u.perRoom + '</b></div>' +
          '<div class="bp-read"><span>' + BP.tt('שירותים / מקלחות / כיורים', 'สุขา/ฝักบัว/อ่าง', 'حمامات') +
            '</span><b>' + pr.wc + ' / ' + pr.showers + ' / ' + pr.basins + '</b></div>' +
          '<div class="bp-read"><span>' + BP.tt('משטח מטבח', 'เคาน์เตอร์', 'سطح المطبخ') + '</span><b>' +
            BP.n1(pr.counter) + ' m</b></div>' +
          '<div class="bp-read"><span>' + BP.tt('חלל אוכל', 'ส่วนกลาง', 'صالة') + '</span><b>' +
            BP.n1(pr.dining) + ' \u05de"\u05e8</b></div>' +
          '<div class="bp-read"><span>' + BP.tt('שטח כולל', 'พื้นที่รวม', 'المساحة الكلية') + '</span><b>' +
            BP.n1(pr.total) + ' \u05de"\u05e8</b></div>' +
        '</div></div>' +
      '<div class="bp-pane">' + dimsAcc + siteAcc + floorAcc + labourAcc +
        '<details class="bp-acc"><summary>' + BP.tt('בסיס התכנון', 'พื้นฐานการออกแบบ', 'أساس التصميم') +
          '</summary><div>' +
          '<div class="bp-lbl">' + BP.tt('אופן הביצוע', 'รูปแบบงาน', 'نوع العمل') + '</div>' +
          '<select class="bp-in" onchange="BuildPlan.setLiving(' + id + ',\'mode\',this.value)">' +
            '<option value="fitout"' + (u.mode === 'fitout' ? ' selected' : '') + '>' +
              BP.tt('התאמת מבנה קיים — מחיצות ופנים בלבד', 'ปรับปรุงอาคารเดิม', 'تجهيز مبنى قائم') + '</option>' +
            '<option value="full"' + (u.mode === 'full' ? ' selected' : '') + '>' +
              BP.tt('הקמה מלאה כולל מעטפת', 'สร้างใหม่ทั้งหมด', 'إنشاء كامل') + '</option></select>' +
          '<div class="bp-grid" style="margin-top:8px;">' +
            lc('people', BP.tt('מספר אנשים', 'จำนวนคน', 'عدد الأشخاص'), u.people, 2, 60, 1) +
            lc('perRoom', BP.tt('אנשים לחדר', 'คนต่อห้อง', 'أشخاص لكل غرفة'), u.perRoom, 1, 8, 1) +
            lc('height', BP.tt('גובה פנים (מ\')', 'ความสูง', 'الارتفاع'), u.height, 2.2, 4, 0.05) +
          '</div>' +
          '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:.8rem;">' +
            '<label><input type="checkbox"' + (u.blockWet ? ' checked' : '') +
              ' onchange="BuildPlan.setLiving(' + id + ',\'blockWet\',this.checked)"> ' +
              BP.tt('קירות בלוק בחדרים רטובים', 'ผนังบล็อกห้องน้ำ', 'جدران بلوك للحمامات') + '</label>' +
            '<label><input type="checkbox"' + (u.ac ? ' checked' : '') +
              ' onchange="BuildPlan.setLiving(' + id + ',\'ac\',this.checked)"> ' +
              BP.tt('מיזוג', 'แอร์', 'تكييف') + '</label>' +
            '<label><input type="checkbox"' + (u.laundry !== false ? ' checked' : '') +
              ' onchange="BuildPlan.setLiving(' + id + ',\'laundry\',this.checked)"> ' +
              BP.tt('חדר כביסה', 'ห้องซักผ้า', 'غرفة غسيل') + '</label>' +
          '</div>' +
          '<div class="bp-grid" style="margin-top:8px;">' +
            lc('tileH', BP.tt('גובה חיפוי בחדרים רטובים (מ\')', 'ความสูงกระเบื้อง', 'ارتفاع البلاط'), u.tileH || 2.1, 1.2, 3, 0.05) +
          '</div>' +
          '<div class="bp-grid" style="margin-top:8px;">' +
            '<div><div class="bp-lbl">' + BP.tt('חומר מחיצות', 'วัสดุผนัง', 'مادة القواطع') + '</div>' +
              '<select class="bp-in" onchange="BuildPlan.setLiving(' + id + ',\'partition\',this.value)">' +
              cladOptions(u.partition) + '</select></div>' +
            (u.mode === 'full'
              ? '<div><div class="bp-lbl">' + BP.tt('מעטפת', 'เปลือก', 'الغلاف') + '</div>' +
                '<select class="bp-in" onchange="BuildPlan.setLiving(' + id + ',\'envelope\',this.value)">' +
                cladOptions(u.envelope) + '</select></div>'
              : '') +
          '</div>' +
          '<button class="bp-btn warn" style="margin-top:10px;" onclick="BuildPlan.delLiving(' + id + ')">' +
            '\ud83d\uddd1 ' + BP.tt('הסר מגורים', 'ลบที่พัก', 'إزالة السكن') + '</button>' +
        '</div></details>' +
        '<details class="bp-acc"><summary>' + BP.tt('תקני תכנון', 'เกณฑ์', 'معايير') + '</summary><div>' +
          '<div style="font-size:.74rem;color:var(--text-muted,#888);margin-bottom:8px;">' +
            BP.tt('אלה מוסכמות מקצועיות ולא תקן מחייב. דרישות משרד העבודה לאתר מסוים עשויות להיות מחמירות יותר.',
               'เป็นแนวปฏิบัติ ไม่ใช่มาตรฐานบังคับ',
               'هذه أعراف مهنية وليست معياراً ملزماً') + '</div>' +
          '<div class="bp-grid">' +
            lc('perPerson', BP.tt('מ"ר שינה לאדם', 'ตร.ม./คน', 'م² لكل شخص'), u.perPerson, 2, 8, 0.5) +
            lc('wcPer', BP.tt('אנשים לאסלה', 'คน/สุขา', 'أشخاص/مرحاض'), u.wcPer, 4, 15, 1) +
            lc('showerPer', BP.tt('אנשים למקלחת', 'คน/ฝักบัว', 'أشخاص/دُش'), u.showerPer, 4, 15, 1) +
            lc('basinPer', BP.tt('אנשים לכיור', 'คน/อ่าง', 'أشخاص/حوض'), u.basinPer, 3, 12, 1) +
            lc('counterPer', BP.tt('מ\' משטח לאדם', 'ม.เคาน์เตอร์/คน', 'م سطح/شخص'), u.counterPer, 0.2, 1, 0.05) +
            lc('diningPer', BP.tt('מ"ר אוכל לאדם', 'ตร.ม.ส่วนกลาง/คน', 'م² صالة/شخص'), u.diningPer, 0.6, 3, 0.1) +
          '</div></div></details>' +
      '</div></div>';
  }

  BP.addLiving = function addLiving(id) {
    var p = BP.projById(id);
    if (!p || typeof LivingUnit === 'undefined') return;
    p.living = LivingUnit.norm({ people: 20 });
    BP.saveP(); BP.open(id);
  };
  BP.delLiving = function delLiving(id) {
    var p = BP.projById(id);
    if (!p) return;
    p.living = null;
    BP.saveP(); BP.open(id);
  };
  var BOOLL = { blockWet: 1, ac: 1, laundry: 1 };
  var TEXTL = { mode: 1, partition: 1, envelope: 1, notes: 1, dimMode: 1, floor: 1, tileMethod: 1 };
  BP.setLiving = function setLiving(id, k, v) {
    var p = BP.projById(id);
    if (!p || !p.living) return;
    if (String(k).indexOf('site.') === 0) {
      p.living.site = p.living.site || { dx: 0, dy: 0, rot: 0 };
      p.living.site[String(k).slice(5)] = Number(v) || 0;
    } else {
      p.living[k] = BOOLL[k] ? !!v : TEXTL[k] ? String(v) : (Number(v) || 0);
    }
    // Switching to typed dimensions starts from the computed ones, so the
    // plan does not collapse to nothing before the first number is typed.
    if (k === 'dimMode' && v === 'fixed' && !(p.living.lenM > 0 && p.living.widM > 0)) {
      var auto = JSON.parse(JSON.stringify(p.living));
      auto.dimMode = 'auto';
      var pr0 = LivingUnit.program(auto);
      p.living.lenM = BP.n1(pr0.length);
      p.living.widM = BP.n1(pr0.width);
    }
    BP.saveP(); BP.open(id);
  };

  // ── bill of quantities: read it, or edit it ──────────────────────────
  // View mode is the bill as it will be sent: lines grouped by topic, with
  // subtotals. Edit mode shows every line, including those left out, with
  // a box to include it, its quantity and unit price editable, and a form
  // for lines of your own under any topic, new or existing.
  function matTab(p, rows, tot) {
    var h = '';
    var warn = BP.boqChecks ? BP.boqChecks(p, rows) : [];
    if (warn.length) {
      h += '<div class="bp-card" style="border-inline-start:3px solid var(--warn,#e0a030);">' +
        '<b>\u26a0\ufe0f ' + BP.tt('בדיקת סבירות', 'ตรวจความสมเหตุสมผล', 'فحص المعقولية') + '</b>' +
        '<div style="font-size:.8rem;line-height:1.7;margin-top:4px">' +
        warn.map(function (x) { return BP.esc(x); }).join('<br>') + '</div></div>';
    }
    var all = BP.takeoffAll(p), edit = !!BP._boqEdit, id = p.id;
    var nEx = all.filter(function (r) { return r.excluded; }).length;
    var nOwn = all.filter(function (r) { return r.src === 'add'; }).length;
    var nSet = all.filter(function (r) { return r.qtySet || r.price != null; }).length;
    var B = p.boq || { exG: [] };
    // topics in the order they first appear
    var groups = [], byG = {};
    all.forEach(function (r) {
      if (!byG[r.grp]) { byG[r.grp] = []; groups.push(r.grp); }
      byG[r.grp].push(r);
    });
    var lineTotal = function (r) { var lp = BP.linePrice(r); return lp > 0 ? r.qty * lp : 0; };
    var muted = 'font-size:.7rem;color:var(--text-muted,#888);';

    h += '<div class="bp-card bp-boq">' +
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">' +
        '<button class="bp-btn' + (edit ? '' : ' ghost') + '" onclick="BuildPlan.boqMode(' + id + ')">' +
          (edit ? '\u2713 ' + BP.tt('סיום עריכה', 'เสร็จ', 'إنهاء التحرير') : '\u270e ' + BP.tt('ערוך כתב כמויות', 'แก้ไขรายการ', 'حرّر الكميات')) + '</button>' +
        '<span style="font-size:.76rem;color:var(--text-muted,#888);">' +
          (all.length - nEx) + ' ' + BP.tt('שורות', 'รายการ', 'بنود') +
          (nEx ? ' \u00b7 ' + nEx + ' ' + BP.tt('לא נכללות', 'ไม่รวม', 'مستبعدة') : '') +
          (nSet ? ' \u00b7 ' + nSet + ' ' + BP.tt('עם ערך ידני', 'แก้ไขเอง', 'معدلة يدوياً') : '') +
          (nOwn ? ' \u00b7 ' + nOwn + ' ' + BP.tt('שלך', 'ของคุณ', 'خاصة بك') : '') + '</span>' +
      '</div>';

    groups.forEach(function (g) {
      var list = byG[g];
      var gOff = (B.exG || []).indexOf(g) >= 0;
      var vis = edit ? list : list.filter(function (r) { return !r.excluded; });
      if (!vis.length && !edit) return;
      var sub = list.reduce(function (a, r) { return a + (r.excluded ? 0 : lineTotal(r)); }, 0);
      h += '<div class="bp-boq-g" data-g="' + BP.esc(g) + '" style="margin-top:10px;' + (gOff ? 'opacity:.55;' : '') + '">' +
        '<div style="display:flex;gap:8px;align-items:center;font-weight:800;padding:6px 0;border-bottom:2px solid var(--g5,#81c784);">' +
          (edit ? '<input type="checkbox"' + (gOff ? '' : ' checked') + ' onchange="BuildPlan.boqExG(' + id + ',this)" title="' +
                  BP.esc(BP.tt('כלול את כל הנושא', 'รวมทั้งหมวด', 'تضمين الموضوع كله')) + '">' : '') +
          '<span style="flex:1;">' + BP.esc(g) + '</span>' +
          '<span style="font-size:.8rem;">' + (sub > 0 ? BP.money(sub) : '') + '</span>' +
        '</div>';
      vis.forEach(function (r) {
        var lp = BP.linePrice(r), cat = BP.profByName(r.name), catP = cat && cat.price > 0 ? cat.price : 0;
        var off = r.excluded;
        if (!edit) {
          h += '<div class="bp-tot"><span>' + BP.esc(BP.dsp(r.name)) +
            (r.qtySet ? ' <span title="' + BP.esc(BP.tt('כמות שנקבעה ידנית', 'ปริมาณที่ตั้งเอง', 'كمية يدوية')) + '">\u270e</span>' : '') +
            (r.note ? '<br><span style="' + muted + '">' + BP.esc(BP.dsp(r.note)) + '</span>' : '') + '</span>' +
            '<span style="white-space:nowrap;text-align:end;">' + BP.n1(r.qty) + ' ' + BP.esc(BP.dsp(r.unit)) +
            (r.kg ? '<br><span style="' + muted + '">' + BP.n1(r.kg) + ' kg</span>' : '') +
            (function () {
              var alt = (r.src === 'calc' && BP.altProfiles) ? BP.altProfiles(r.name, 2) : [];
              if (!alt.length) return '';
              return '<br><span style="font-size:.68rem;color:var(--text-muted,#888);">\u21c4 ' +
                BP.tt('חלופה', 'ทางเลือก', 'بديل') + ': ' +
                alt.map(function (a) { return BP.esc(BP.dsp(a.name)) + ' (\u2212' + Math.round(a.saveRatio * 100) + '%)'; }).join(', ') + '</span>';
            })() +
            (lp > 0 ? '<br><span style="font-size:.72rem;">' + BP.money(r.qty * lp) + (r.price != null ? ' \u270e' : '') + '</span>' : '') +
            '</span></div>';
          return;
        }
        // edit mode: one compact row per line
        var own = r.src === 'add';
        h += '<div class="bp-boq-r" data-k="' + BP.esc(r.key) + '" style="display:flex;gap:6px;align-items:flex-start;flex-wrap:wrap;padding:7px 0;' +
          'border-bottom:1px solid rgba(0,0,0,.07);' + (off ? 'opacity:.5;' : '') + '">' +
          '<input type="checkbox" style="margin-top:6px"' + (off ? '' : ' checked') + ' onchange="BuildPlan.boqEx(' + id + ',this)">' +
          '<div style="flex:1 1 180px;min-width:150px;">' +
            (own ? '<input class="bp-in" style="width:100%" data-f="name" value="' + BP.esc(r.name) + '" onchange="BuildPlan.boqSet(' + id + ',this)">'
                 : '<span style="' + (off ? 'text-decoration:line-through;' : '') + '">' + BP.esc(BP.dsp(r.name)) + '</span>') +
            (r.note ? '<div style="' + muted + '">' + BP.esc(BP.dsp(r.note)) + '</div>' : '') +
          '</div>' +
          '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">' +
            '<input class="bp-in" type="number" step="any" min="0" data-f="qty" style="width:86px" value="' + BP.n2(r.qty) + '" onchange="BuildPlan.boqSet(' + id + ',this)">' +
            (own ? '<input class="bp-in" data-f="unit" style="width:58px" value="' + BP.esc(r.unit) + '" onchange="BuildPlan.boqSet(' + id + ',this)">'
                 : '<span style="font-size:.8rem;">' + BP.esc(BP.dsp(r.unit)) + '</span>') +
            '<span style="font-size:.75rem;opacity:.6;">\u00d7</span>' +
            '<input class="bp-in" type="number" step="any" min="0" data-f="price" style="width:86px" value="' + (r.price != null ? BP.n2(r.price) : '') +
              '" placeholder="' + (catP ? BP.n2(catP) : BP.esc(BP.tt('מחיר', 'ราคา', 'السعر'))) + '" onchange="BuildPlan.boqSet(' + id + ',this)">' +
            '<span style="font-size:.78rem;min-width:74px;text-align:end;">' + (lp > 0 && !off ? BP.money(r.qty * lp) : '') + '</span>' +
            (own ? '<button class="bp-btn ghost" style="padding:4px 8px" onclick="BuildPlan.boqDel(' + id + ',this)">\ud83d\uddd1</button>' : '') +
          '</div>' +
          (!own && (r.qtySet || r.price != null)
            ? '<div style="flex-basis:100%;' + muted + '">' +
                (r.qtySet ? BP.tt('מחושב', 'คำนวณ', 'محسوب') + ': ' + BP.n2(r.calcQty) + ' ' + BP.esc(BP.dsp(r.unit)) + ' ' : '') +
                (r.price != null && catP ? BP.tt('מחיר קטלוג', 'ราคาแคตตาล็อก', 'سعر الكتالوج') + ': ' + BP.money(catP) + ' ' : '') +
                '<button class="bp-btn ghost" style="padding:2px 8px;font-size:.72rem" onclick="BuildPlan.boqReset(' + id + ',this)">\u21ba ' +
                  BP.tt('חזור לחישוב', 'กลับค่าคำนวณ', 'عد للمحسوب') + '</button></div>'
            : '') +
        '</div>';
      });
      h += '</div>';
    });

    // a line of your own, under any topic
    var gl = groups.map(function (g) { return '<option value="' + BP.esc(g) + '"></option>'; }).join('');
    var units = ["\u05d9\u05d7'", '\u05de"\u05e8', "\u05de'", '\u05de"\u05e7', '\u05e7"\u05d2', '\u05dc\u05d9\u05d8\u05e8', '\u05e9\u05e2\u05d5\u05ea', '\u05e7\u05d5\u05de\u05e4\u05dc\u05d8'];
    h += '<div style="margin-top:14px;padding:10px;border:1px dashed var(--g5,#81c784);border-radius:10px;">' +
      '<b style="font-size:.85rem;">\u2795 ' + BP.tt('שורה חדשה', 'เพิ่มรายการ', 'بند جديد') + '</b>' +
      '<div style="font-size:.72rem;color:var(--text-muted,#888);margin:2px 0 8px;">' +
        BP.tt('כל דבר שאינו בתוכנית: עבודות פיתוח, הובלה, מנוף, היתרים, ציוד. נושא חדש או קיים.',
              'งานใดๆ ที่ไม่อยู่ในแผน', 'أي بند ليس في المخطط') + '</div>' +
      '<div class="bp-grid">' +
        '<div><div class="bp-lbl">' + BP.tt('נושא', 'หมวด', 'الموضوع') + '</div>' +
          '<input class="bp-in" id="bqG" list="bqGl" placeholder="' + BP.esc(BP.tt('תוספות', 'รายการเพิ่ม', 'إضافات')) + '"><datalist id="bqGl">' + gl + '</datalist></div>' +
        '<div><div class="bp-lbl">' + BP.tt('תיאור', 'รายละเอียด', 'الوصف') + '</div><input class="bp-in" id="bqN"></div>' +
        '<div><div class="bp-lbl">' + BP.tt('כמות', 'จำนวน', 'الكمية') + '</div><input class="bp-in" id="bqQ" type="number" step="any" min="0" value="1"></div>' +
        '<div><div class="bp-lbl">' + BP.tt('יחידה', 'หน่วย', 'الوحدة') + '</div><input class="bp-in" id="bqU" list="bqUl" value="' + units[0] + '"><datalist id="bqUl">' +
          units.map(function (u) { return '<option value="' + BP.esc(u) + '"></option>'; }).join('') + '</datalist></div>' +
        '<div><div class="bp-lbl">' + BP.tt('מחיר ליחידה (לא חובה)', 'ราคาต่อหน่วย', 'سعر الوحدة') + '</div><input class="bp-in" id="bqP" type="number" step="any" min="0"></div>' +
        '<div><div class="bp-lbl">' + BP.tt('הערה', 'หมายเหตุ', 'ملاحظة') + '</div><input class="bp-in" id="bqNote"></div>' +
      '</div>' +
      '<button class="bp-btn" style="margin-top:8px;" onclick="BuildPlan.boqAdd(' + id + ')">\u2795 ' + BP.tt('הוסף לכתב הכמויות', 'เพิ่ม', 'أضف') + '</button>' +
    '</div>';

    h += '<div class="bp-tot" style="border:none;font-weight:800;margin-top:10px;"><span>' +
      BP.tt('משקל פלדה', 'น้ำหนักเหล็ก', 'وزن الحديد') + '</span><span>' +
      BP.n1(tot.kg) + ' kg \u00b7 ' + BP.n2(tot.kg / 1000) + ' ' + BP.tt('טון', 'ตัน', 'طن') + '</span></div>' +
      '<div class="bp-tot" style="border:none;font-weight:800;font-size:1rem;"><span>' +
      BP.tt('עלות חומרים', 'ต้นทุนวัสดุ', 'تكلفة المواد') + '</span><span>' + BP.money(tot.cost) + '</span></div>' +
      (tot.unpriced ? '<div style="font-size:.75rem;color:#e65100;">\u26a0\ufe0f ' + tot.unpriced +
        ' ' + BP.tt('פריטים ללא מחיר', 'ไม่มีราคา', 'بدون سعر') + '</div>' : '') +
      '</div>';
    return h;
  }

  // ── BOQ edit handlers ──
  // A control carries its line in data-k on its row and its topic in data-g
  // on its section, so names full of quotes never travel through onclick.
  function boqOf(p) { if (!p.boq) p.boq = BP.normBoq({}); return p.boq; }
  function boqReopen(id) {
    var bk = document.querySelector('.bp-back'), y = bk ? bk.scrollTop : 0;
    BP.saveP(); BP.open(id);
    var bk2 = document.querySelector('.bp-back'); if (bk2) bk2.scrollTop = y;
  }
  function rowKey(el) { var r = el && el.closest('[data-k]'); return r ? r.getAttribute('data-k') : ''; }
  BP.boqMode = function boqMode(id) { BP._boqEdit = !BP._boqEdit; boqReopen(id); };
  BP.boqEx = function boqEx(id, el) {
    var p = BP.projById(id); if (!p) return;
    var B = boqOf(p), k = rowKey(el);
    if (k.indexOf('add:') === 0) {
      B.add.forEach(function (a) { if ('add:' + a.id === k) a.off = !el.checked; });
    } else {
      B.ex = B.ex.filter(function (x) { return x !== k; });
      if (!el.checked) B.ex.push(k);
    }
    boqReopen(id);
  };
  BP.boqExG = function boqExG(id, el) {
    var p = BP.projById(id); if (!p) return;
    var B = boqOf(p), g = el.closest('[data-g]').getAttribute('data-g');
    B.exG = B.exG.filter(function (x) { return x !== g; });
    if (!el.checked) B.exG.push(g);
    boqReopen(id);
  };
  BP.boqSet = function boqSet(id, el) {
    var p = BP.projById(id); if (!p) return;
    var B = boqOf(p), k = rowKey(el), f = el.getAttribute('data-f'), v = el.value;
    if (k.indexOf('add:') === 0) {
      B.add.forEach(function (a) {
        if ('add:' + a.id !== k) return;
        if (f === 'qty') a.qty = Math.max(0, Number(v) || 0);
        else if (f === 'price') { if (v === '') delete a.price; else a.price = Math.max(0, Number(v) || 0); }
        else if (f === 'name' && String(v).trim()) a.name = String(v).trim().slice(0, 160);
        else if (f === 'unit') a.unit = String(v || '').slice(0, 20);
      });
    } else {
      var o = null;
      B.ov.forEach(function (x) { if (x.k === k) o = x; });
      if (!o) { o = { k: k }; B.ov.push(o); }
      if (f === 'qty') { if (v === '') delete o.qty; else o.qty = Math.max(0, Number(v) || 0); }
      if (f === 'price') { if (v === '') delete o.price; else o.price = Math.max(0, Number(v) || 0); }
      B.ov = B.ov.filter(function (x) { return x.qty != null || x.price != null; });
    }
    boqReopen(id);
  };
  BP.boqReset = function boqReset(id, el) {
    var p = BP.projById(id); if (!p) return;
    var B = boqOf(p), k = rowKey(el);
    B.ov = B.ov.filter(function (x) { return x.k !== k; });
    boqReopen(id);
  };
  BP.boqDel = function boqDel(id, el) {
    var p = BP.projById(id); if (!p) return;
    var B = boqOf(p), k = rowKey(el);
    B.add = B.add.filter(function (a) { return 'add:' + a.id !== k; });
    boqReopen(id);
  };
  BP.boqAdd = function boqAdd(id) {
    var p = BP.projById(id); if (!p) return;
    var v = function (i) { var e = document.getElementById(i); return e ? String(e.value || '').trim() : ''; };
    var name = v('bqN');
    if (!name) { if (BP.toast) BP.toast('\u26a0\ufe0f ' + BP.tt('חסר תיאור', 'ไม่มีรายละเอียด', 'الوصف مفقود')); return; }
    var B = boqOf(p);
    var a = { id: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: name.slice(0, 160),
              qty: Math.max(0, Number(v('bqQ')) || 0), unit: v('bqU') || "\u05d9\u05d7'", grp: v('bqG').slice(0, 120),
              note: v('bqNote').slice(0, 200), off: false };
    if (v('bqP') !== '') a.price = Math.max(0, Number(v('bqP')) || 0);
    B.add.push(a);
    BP._boqEdit = true;
    boqReopen(id);
  };

  function siteTab(p) {
    var has = p.footprint && p.footprint.length >= 3;
    return '<div class="bp-card">' +
      (has ? '<div class="bp-tot"><span>' + BP.tt('שטח מסומן', 'พื้นที่ที่วาด', 'المساحة المرسومة') +
        '</span><strong>' + BP.n1(p.footprintArea) + ' \u05de"\u05e8 (' +
        BP.n2(p.footprintArea / 1000) + ' ' + BP.tt('דונם', 'ดูนัม', 'دونم') + ')</strong></div>' +
        '<div class="bp-tot" style="border:none;"><span>' + BP.tt('נקודות', 'จุด', 'نقاط') +
        '</span><strong>' + p.footprint.length + '</strong></div>'
        : '<div class="bp-empty">' + BP.tt('הפרויקט עדיין לא ממוקם על המפה.',
            'ยังไม่ได้กำหนดตำแหน่ง', 'لم يُحدَّد الموقع بعد') + '</div>') +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">' +
        '<button class="bp-btn" onclick="BuildPlan.placeFromDims(' + p.id + ')">\u2b1a ' +
          BP.tt('מקם לפי המידות', 'วางตามขนาด', 'ضع حسب الأبعاد') +
          ' (' + BP.n1(p.dims.span) + '\u00d7' + BP.n1(p.dims.length) + ')</button>' +
        '<button class="bp-btn ghost" onclick="BuildPlan.startRect(' + p.id + ')">\u25ad ' +
          (has ? BP.tt('ערוך / הזז / סובב', 'แก้ไข / ย้าย / หมุน', 'تحرير / نقل / تدوير')
               : BP.tt('צייר מלבן', 'วาดสี่เหลี่ยม', 'ارسم مستطيلاً')) + '</button>' +
        (p.rect && p.rect.w > 0
          ? '<button class="bp-btn ghost" onclick="BuildPlan.dimsFromRect(' + p.id + ')">\u2b07 ' +
            BP.tt('קח מידות מהמלבן', 'ใช้ขนาดจากรูป', 'خذ الأبعاد من المستطيل') + '</button>'
          : '') +
        '<button class="bp-btn ghost" onclick="BuildPlan.startFootprint(' + p.id + ')">\u2b20 ' +
          (has ? BP.tt('סמן מחדש נקודה-נקודה', 'วาดทีละจุด', 'ارسم نقطة بنقطة')
               : BP.tt('סמן נקודה-נקודה', 'วาดทีละจุด', 'ارسم نقطة بنقطة')) + '</button>' +
        (has ? '<button class="bp-btn ghost" onclick="BuildPlan.zoomTo(' + p.id + ')">\ud83d\udd0d ' +
          BP.tt('הצג במפה', 'ดูบนแผนที่', 'عرض على الخريطة') + '</button>' +
          '<button class="bp-btn ghost" onclick="BuildPlan.useFootprint(' + p.id + ')">\u2b07 ' +
          BP.tt('קח מידות מהשטח', 'ใช้ขนาดจากพื้นที่', 'استخدم أبعاد المساحة') + '</button>' : '') +
      '</div>' +
      (has ? '<div style="font-size:.75rem;color:var(--text-muted,#888);margin-top:8px;">' +
        BP.tt('שטח שסומן על המפה גובר על המידות שהוקלדו בחישוב הבטון.',
           'พื้นที่จากแผนที่มีผลเหนือค่าที่พิมพ์', 'المساحة المرسومة تتقدم على المدخلة') + '</div>' : '') +
    '</div>' +
    '<div class="bp-card"><div class="bp-lbl" style="margin-bottom:6px;">\ud83d\udd27 ' +
      BP.tt('קישור לתחזוקה', 'เชื่อมกับซ่อมบำรุง', 'الربط بالصيانة') + '</div>' +
      '<div id="bpLink"></div></div>';
  }


})(BuildPlanInternals);
