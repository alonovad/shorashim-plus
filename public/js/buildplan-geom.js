/* buildplan-geom.js — portal-frame geometry and material takeoff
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
  //  GEOMETRY + TAKEOFF
  // ══════════════════════════════════════════════════════════════════
  BP.geom = function geom(d) {
    // A mono-pitch (chad-shipui) roof slopes ONCE across the whole span, so
    // its rise is taken over the full span and one rafter spans it; a gable
    // rises over half the span and takes two. Same convention as
    // shed3d.js, which has always built the mono roof correctly while this
    // function computed gable numbers for it.
    var mono = d.roofType === 'mono';
    var half = d.span / 2;
    var run = mono ? d.span : half;          // horizontal run of one slope
    var slopes = mono ? 1 : 2;               // rafters per frame, purlin sets
    var rise = run * Math.tan(d.pitch * Math.PI / 180);
    var rafterLen = Math.sqrt(run * run + rise * rise);
    // Bays are made to fit the length rather than left with a remainder —
    // a fabricator spaces frames evenly, so the actual spacing is derived
    // back from the frame count and shown to the user.
    var bays = Math.max(1, Math.round(d.length / d.bay));
    var actualBay = d.length / bays;
    var frames = bays + 1;
    // Frames that stand on their own columns. With colEvery > 1 only every
    // Nth frame has columns (always both end frames); the rest bear on the
    // longitudinal girder. colEvery 1 is every frame — unchanged.
    var ce = d.colEvery > 1 ? d.colEvery : 1;
    var colFrameIdx = [];
    for (var fi = 0; fi < frames; fi++) {
      if (fi % ce === 0 || fi === frames - 1) colFrameIdx.push(fi);
    }
    var colFrames = colFrameIdx.length;
    var cols = colFrames * (d.colLines === 3 ? 3 : 2);
    var purlinRuns = Math.ceil(rafterLen / d.purlinSp) + 1;   // per slope
    var girtRows = Math.max(0, Math.ceil(d.eaves / d.girtSp) - 1);
    var roofArea = slopes * rafterLen * d.length;
    // The triangle a slope adds above eaves level on the wall it climbs.
    // Gable: one at each end, span x rise / 2. Mono: the two end walls are
    // right trapezoids whose triangular part is the same figure, so the
    // term is identical — but the mono ALSO has one long wall standing a
    // full `rise` taller than the other, which the gable does not, and
    // that term was simply missing.
    var gable = d.span * rise / 2;                            // one triangle
    var wallH = (d.wallMode === 'half' ? d.eaves * 0.5 : d.eaves);
    var wallArea = (d.wallMode !== 'open')
      ? (2 * d.length + 2 * d.span) * wallH + 2 * gable + (mono ? d.length * rise : 0)
      : 0;
    // Column steel is the sum of the lines, not the count times one height:
    // a mono-pitch stands its far line at eaves + rise. colLines 3 puts the
    // middle line at the slope's midpoint.
    var colH = mono
      ? (d.colLines === 3 ? [d.eaves, d.eaves + rise / 2, d.eaves + rise]
                          : [d.eaves, d.eaves + rise])
      : (d.colLines === 3 ? [d.eaves, d.eaves + rise, d.eaves]
                          : [d.eaves, d.eaves]);
    // Columns that stop short of the roof (existing poles under a girder).
    if (d.colH > 0) colH = colH.map(function () { return d.colH; });
    var colLen = colFrames * colH.reduce(function (s, h) { return s + h; }, 0);
    return {
      half: half, run: run, slopes: slopes, mono: mono,
      rise: rise, rafterLen: rafterLen, bays: bays, actualBay: actualBay,
      frames: frames, cols: cols, colH: colH, colLen: colLen,
      colFrames: colFrames, colFrameIdx: colFrameIdx,
      purlinRuns: purlinRuns, girtRows: girtRows,
      roofArea: roofArea, wallArea: wallArea, gable: gable,
      ridgeH: d.eaves + rise, footprint: d.span * d.length,
      perimeter: 2 * (d.span + d.length)
    };
  };

  // Preliminary pad-footing check. Tributary area per column × roof load
  // gives the axial load; required area = load / allowable bearing.
  // This is a SIZING AID, not a structural design — it assumes uniform
  // load, no wind uplift, no moment at the base and a homogeneous soil,
  // and the UI says so. A real footing needs an engineer and a soil report.
  BP.footing = function footing(d) {
    var g = BP.geom(d);
    var trib = g.actualBay * (d.colEvery > 1 ? d.colEvery : 1) * (d.span / 2);  // per column, m²
    var axial = trib * d.roofLoad;                  // kN
    var selfW = d.footW * d.footW * d.footD * 25;   // pad self-weight, kN
    var reqA = (axial + selfW) / d.soilBearing;     // m²
    var reqSide = Math.sqrt(Math.max(reqA, 0.01));
    var n = g.cols;
    return {
      trib: trib, axial: axial, reqSide: reqSide, n: n,
      ok: d.footW >= reqSide,
      suggest: Math.ceil(reqSide * 10) / 10,
      volEach: d.footW * d.footW * d.footD,
      volAll: n * d.footW * d.footW * d.footD
    };
  };

  // A slab that is not concrete: asphalt over a compacted base, or the
  // compacted base alone. Pushes its lines and returns true; returns false
  // for concrete, which the callers bill as before (concrete + mesh).
  // Priced from the catalogue by these names, like every other line.
  BP.surfaceLines = function surfaceLines(d, area, w, push, grp) {
    if (!d || !(area > 0) || !d.surface || d.surface === 'concrete') return false;
    var mm = BP.dsp("מ'"), m2 = BP.dsp('מ"ר');
    if (d.surface === 'asphalt') {
      push('אספלט', area * w, 'מ"ר', BP.tt('עובי', 'หนา', 'سماكة') + ' ' + d.slabTh + ' ' + mm, grp);
    }
    push('מצע מהודק', area * d.baseTh * w, 'מ"ק', BP.n1(area) + ' ' + m2 + ' \u00d7 ' + d.baseTh + ' ' + mm, grp);
    return true;
  };

  BP.concrete = function concrete(p) {
    var d = p.dims;
    var a = BP.slabArea(p);
    var slab = (d.surface && d.surface !== 'concrete') ? 0 : a * d.slabTh;
    var f = (p.type === 'slab' || !d.footings || d.colExisting) ? { volAll: 0, n: 0 } : BP.footing(d);
    return { area: a, slab: slab, footings: f.volAll, pads: f.n, total: slab + f.volAll };
  };

  // The outline of a model read from a scanned plan: the extent of its grid
  // lines in both directions (the largest, when a project holds several).
  BP.planExtent = function planExtent(p) {
    var best = null;
    (p.models || []).forEach(function (m) {
      var f = m && m.frame; if (!f) return;
      var xs = (f.x || []).map(function (a) { return a.p; }).filter(function (v) { return v != null && isFinite(v); });
      var ys = (f.y || []).map(function (a) { return a.p; }).filter(function (v) { return v != null && isFinite(v); });
      if (xs.length < 2 || ys.length < 2) return;
      var L = Math.max.apply(null, xs) - Math.min.apply(null, xs), W = Math.max.apply(null, ys) - Math.min.apply(null, ys);
      if (!(L > 0 && W > 0)) return;
      if (!best || L * W > best.area) best = { L: L, W: W, area: L * W, name: m.name || '' };
    });
    return best;
  };
  BP.slabArea = function slabArea(p) {
    var d = p.dims;
    // A footprint traced on the map beats a typed rectangle — it is the
    // actual ground being poured.
    if (p.footprintArea > 0) return p.footprintArea;
    if (d.slabArea > 0) return d.slabArea;
    // A project built from a scanned plan pours under the frame it drew,
    // not under the sliders' default box.
    if (p.source === 'plan') { var e = BP.planExtent(p); if (e) return e.area; }
    return d.span * d.length;
  };

  // Returns [{name, qty, unit, kg, note}]
  // A project built from drawings is priced from the drawing's own model,
  // not from the sliders. The two describe different buildings: the slider
  // model has one span, one height and one profile per role, and a real
  // sheet has none of that. Until now the bill always came from the
  // sliders, so a plan project quoted a building nobody had drawn.
  //
  // Same row shape as below (name / qty / unit / kg / note), so the quote,
  // the totals and the ledger need no knowledge of where it came from.
  function takeoffFromPlan(p) {
    var out = [];
    var w = 1 + ((p.dims && p.dims.waste || 0) / 100);
    function push(name, qty, unit, note, grp) {
      if (!name || !(qty > 0)) return;
      var pr = BP.profByName(name);
      var kg = (pr && pr.kgPerM && unit === "מ'") ? qty * pr.kgPerM : 0;
      var row = { name: name, qty: qty, unit: unit, kg: kg, note: note || '' };
      if (grp) row.grp = grp;
      out.push(row);
    }
    // Everything a plan project holds besides its frame: a slab poured under
    // it, gates, a living unit, free elements, hand-typed extras. These were
    // missing from a plan project's bill altogether.
    function rest() {
      if (p.planSlab) {
        var d = p.dims, a = BP.slabArea(p), g = BP.tt('משטח בטון', 'พื้นคอนกรีต', 'سطح خرساني');
        // asphalt or compacted base: their own lines, no concrete, no mesh
        if (!BP.surfaceLines(d, a, w, push, g)) {
          push('בטון ב-30', a * d.slabTh * w, 'מ"ק', BP.n1(a) + ' ' + BP.dsp('מ"ר') + ' \u00d7 ' + d.slabTh + ' ' + BP.dsp("מ'"), g);
          if (typeof Rebar !== 'undefined') {
            Rebar.slabTakeoff(d.rebar, a, w).forEach(function (r) { push(r.name, r.qty, r.unit, r.note, g); });
          } else {
            push('רשת פלדה Q188', Math.ceil(a / (6 * 2.35) * 1.1), "יח'", '', g);
          }
        }
      }
      (p.extras || []).forEach(function (e) { if (!e.plan) push(e.name, e.qty, e.unit, ''); });
      componentLines(p).forEach(function (l) { push(l.name, l.qty, l.unit, l.note, l.grp); });
      return out;
    }
    if (typeof Frame === 'undefined' || !Frame.takeoff) return rest();
    (p.models || []).forEach(function (m) {
      if (!m || !m.frame) return;
      var T = Frame.takeoff(m.frame);
      var tag = m.name ? BP.tt('לפי', 'ตาม', 'حسب') + ' ' + m.name : '';
      (T.rows || []).forEach(function (r) {
        // Lengths are metres of that profile; a count with no length (a
        // plate, a fitting) is priced by the piece.
        if (r.len > 0) push(r.sec, r.len * w, "מ'", (r.n ? r.n + ' \u00d7 ' : '') + tag);
        else if (r.n > 0) push(r.sec, r.n, "יח'", tag);
      });
      if (T.concrete > 0) push(BP.tt('בטון יסודות', 'คอนกรีตฐาน', 'خرسانة أساسات'),
        T.concrete * w, 'מ"ק', (T.footings ? T.footings + ' ' + BP.tt('יסודות', 'ฐาน', 'أساسات') : '') + ' ' + tag);
      if (T.blindArea > 0) push(BP.tt('בטון רזה', 'คอนกรีตหยาบ', 'خرسانة نظافة'),
        T.blindArea, 'מ"ר', tag);
    });
    return rest();
  }

  BP.takeoff = function takeoff(p) {
    if (p.source === 'plan') return takeoffFromPlan(p);
    var d = p.dims, out = [];
    var w = 1 + (d.waste / 100);
    var wantStruct = p.hasStruct !== false;
    var wantSlab = p.hasSlab !== false;

    function push(name, qty, unit, note, grp) {
      if (!(qty > 0)) return;
      var pr = BP.profByName(name);
      var kg = (pr && pr.kgPerM && unit === "מ'") ? qty * pr.kgPerM : 0;
      var row = { name: name, qty: qty, unit: unit, kg: kg, note: note || '' };
      if (grp) row.grp = grp;          // the topic the line belongs to (gates, living, free elements)
      out.push(row);
    }

    // ── reinforcement ──
    // The spec on the project is the same object the detail drawing reads,
    // so the bill and the drawing cannot disagree about what is in the
    // concrete. Defaults are Q188 in slabs and 4Ø12 + Ø8@20 in pads, which
    // is what the hardcoded lines below used to assume — no existing
    // project reprices because of this change.
    function pushSlabSteel(area, note) {
      if (!(area > 0)) return;
      if (typeof Rebar === 'undefined') {
        push('רשת פלדה Q188', Math.ceil(area / (6 * 2.35) * 1.1), "יח'", note);
        return;
      }
      Rebar.slabTakeoff(d.rebar, area, w).forEach(function (r) {
        push(r.name, r.qty, r.unit, note ? note + ' \u00b7 ' + r.note : r.note);
      });
    }
    function pushPadSteel(n, side, depth) {
      if (!(n > 0)) return;
      if (typeof Rebar === 'undefined') {
        push('ברזל זיון 12 מ"מ', n * side * 8 * 2 * w, "מ'",
          BP.tt('כלוב זיון לבסיסים', 'เหล็กฐาน', 'تسليح القواعد'));
        return;
      }
      Rebar.padTakeoff(d.rebar, { n: n, w: side, d: depth, waste: w })
        .forEach(function (r) { push(r.name, r.qty, r.unit, r.note); });
    }

    if (p.type === 'slab') {
      var a = BP.slabArea(p);
      if (!BP.surfaceLines(d, a, w, push, '')) {
        push('בטון ב-30', a * d.slabTh * w, 'מ"ק',
          BP.n1(a) + ' ' + BP.dsp('מ"ר') + ' \u00d7 ' + d.slabTh + ' ' + BP.dsp("מ'"));
        pushSlabSteel(a, '');
        // Edge trimmers around the perimeter, two per side. The diameter
        // follows the spec rather than being frozen at Ø12.
        var edgeD = (typeof Rebar !== 'undefined' && d.rebar) ? d.rebar.mainD : 12;
        push('ברזל זיון ' + edgeD + ' מ"מ', Math.sqrt(a) * 4 * 2 * w, "מ'",
          BP.tt('היקף וחיזוקים', 'ขอบและเสริม', 'محيط وتقوية'));
      }
      (p.extras || []).forEach(function (e) { push(e.name, e.qty, e.unit, ''); });
      componentLines(p).forEach(function (l) { push(l.name, l.qty, l.unit, l.note, l.grp); });
      return out;
    }

    var g = BP.geom(d);
    // No structure requested — a gate-only or slab-only project skips the
    // entire frame. This is the fix for a project named "שער" that was
    // billed 4.5 tonnes of steel and a 200 m2 roof nobody asked for.
    if (!wantStruct) {
      if (wantSlab) {
        var sa = BP.slabArea(p);
        if (!BP.surfaceLines(d, sa, w, push, '')) {
          push('בטון ב-30', sa * d.slabTh * w, 'מ"ק', BP.tt('רצפה', 'พื้น', 'أرضية'));
          pushSlabSteel(sa, BP.tt('רצפה', 'พื้น', 'أرضية'));
        }
      }
      (p.extras || []).forEach(function (e) { push(e.name, e.qty, e.unit, ''); });
      componentLines(p).forEach(function (l) { push(l.name, l.qty, l.unit, l.note, l.grp); });
      return out;
    }
    // Columns are billed per line at that line's own height. On a mono the
    // far line is a full `rise` taller, which the old single-height line
    // never charged for.
    // Existing columns are drawn but not bought.
    if (!d.colExisting) {
      push(d.colProfile,    g.colLen * w, "מ'",
        g.cols + ' ' + BP.tt('עמודים', 'เสา', 'أعمدة') + ' \u00b7 ' +
        g.colH.map(function (h) { return BP.n1(h); }).join(' / ') + ' ' + BP.dsp("מ'"));
    }
    var nRaf = g.frames * g.slopes;
    if (d.rafterType === 'truss' && d.trussBotProfile) {
      // A lattice truss billed as its parts: top chord, bottom chord, and
      // the verticals and diagonals between them (Pratt, ~1.17 m panels).
      var tDep = d.trussDepth;
      var tPan = Math.max(4, Math.round(g.rafterLen / 1.17));
      var tPL = g.rafterLen / tPan;
      var webLen = (tPan + 1) * tDep + tPan * Math.sqrt(tPL * tPL + tDep * tDep);
      push(d.rafterProfile, nRaf * g.rafterLen * w, "מ'",
        nRaf + ' ' + BP.tt('סבכות — חגורה עליונה', 'โครงถัก — คอร์ดบน', 'جملونات — الوتر العلوي') + ' \u00d7 ' + BP.n1(g.rafterLen) + ' ' + BP.dsp("מ'"));
      push(d.trussBotProfile, nRaf * g.rafterLen * w, "מ'",
        nRaf + ' ' + BP.tt('סבכות — חגורה תחתונה', 'โครงถัก — คอร์ดล่าง', 'جملونات — الوتر السفلي'));
      push(d.trussWebProfile || d.trussBotProfile, nRaf * webLen * w, "מ'",
        BP.tt('ניצבים ואלכסונים', 'ตั้งและทแยง', 'قوائم وأقطار') + ' \u00b7 ' + tPan + ' ' +
        BP.tt('שדות לסבכה', 'ช่องต่อโครงถัก', 'حقول لكل جملون'));
    } else {
      push(d.rafterProfile, nRaf * g.rafterLen * w, "מ'",
        nRaf + ' ' + BP.tt('קורות', 'คาน', 'روافد') + ' \u00d7 ' + BP.n1(g.rafterLen) + ' ' + BP.dsp("מ'"));
    }
    // Longitudinal girders carrying the frames that have no columns: one
    // per column line, top and bottom chords plus a Pratt web on ~1 m panels.
    var gD = BP.girderDepth(d);
    if (gD > 0) {
      var nLines = (d.colLines === 3 ? 3 : 2);
      var gPan = Math.max(2, Math.round(d.length / 1.0));
      var gPL = d.length / gPan;
      var gWeb = (gPan + 1) * gD + gPan * Math.sqrt(gPL * gPL + gD * gD);
      push(d.girderProfile || d.rafterProfile, nLines * 2 * d.length * w, "מ'",
        nLines + ' ' + BP.tt('קורות אורך מסבכיות — חגורות', 'คานตามยาว — คอร์ด', 'عوارض طولية — أوتار') +
        ' \u00b7 ' + BP.tt('עומק', 'ลึก', 'عمق') + ' ' + BP.n1(gD) + ' ' + BP.dsp("מ'"));
      push(d.trussWebProfile || d.girderProfile || d.rafterProfile, nLines * gWeb * w, "מ'",
        BP.tt('קורות אורך — ניצבים ואלכסונים', 'คานตามยาว — ตั้งและทแยง', 'عوارض طولية — قوائم وأقطار'));
    }
    push(d.purlinProfile, g.purlinRuns * g.slopes * d.length * w, "מ'",
      (g.purlinRuns * g.slopes) + ' ' + BP.tt('שורות מרישים', 'แถวแป', 'صفوف') + ' \u00d7 ' + BP.n1(d.length) + ' ' + BP.dsp("מ'"));
    if (d.wallMode !== 'open' && d.wallClad !== 'none') {
      push(d.girtProfile, g.girtRows * g.perimeter * w, "מ'",
        g.girtRows + ' ' + BP.tt('שורות', 'แถว', 'صفوف'));
    }
    // Cladding is billed only when it is actually specified. The model
    // honoured 'ללא' and 'פתוח'; the takeoff did not, so switching the roof
    // off changed the drawing and left the price alone.
    if (d.roofClad !== 'none') {
      push(d.roofClad, g.roofArea * w, 'מ"ר', BP.tt('כולל פחת', 'รวมเผื่อ', 'شامل الهدر'));
    }
    if (d.wallMode !== 'open' && d.wallClad !== 'none') {
      push(d.wallClad, g.wallArea * w, 'מ"ר', BP.tt('כולל פחת', 'รวมเผื่อ', 'شامل الهدر'));
    }
    // ── stiffening steel ───────────────────────────────────────────
    // Haunches and wind bracing were drawn, modelled in 3D and checked by
    // the engineer, and then billed to nobody: neither produced a takeoff
    // line. On a 12x30 shed that is roughly 120 m of steel missing from
    // every quote it ever appeared in.
    //
    // Both are cut from a section already in the catalogue rather than a
    // new one. An unknown profile name resolves to kgPerM 0 and price 0,
    // so inventing 'מוט 16' here would have produced a takeoff line that
    // silently costs nothing — a worse failure than the one being fixed.
    if (d.haunch) {
      // One haunch at each eaves corner: the run along the rafter and the
      // drop down the column, as drawn in the section.
      var hRun = Math.min(d.span * 0.10, 1.2);
      var hRise = Math.min(d.eaves * 0.26, 1.0);
      var haunchLen = Math.sqrt(hRun * hRun + hRise * hRise);
      // Only where a frame stands on columns: a frame on the girder has no
      // knee to brace.
      push(d.haunchProfile || d.rafterProfile, g.colFrames * 2 * haunchLen * w, "מ'",
        BP.tt('חיזוקי פינה', 'ฮันช์', 'تقويات الأركان') + ' \u00b7 ' +
        (g.colFrames * 2) + ' \u00d7 ' + BP.n1(haunchLen) + ' ' + BP.dsp("מ'"));
    }
    if (d.bracing && d.braceType === 'cable') {
      // Tensioned cables: an X in the roof plane of each end bay (per roof
      // panel between column lines) and in each side wall of the end bays,
      // with a turnbuckle per cable.
      var cBays = Math.min(2, Math.max(1, g.bays)), cBay = g.actualBay;
      var panels = (d.colLines === 3) ? 2 : 1, panelW = d.span / panels;
      var cRoof = cBays * panels * 2 * Math.sqrt(cBay * cBay + panelW * panelW);
      var cWall = (d.wallMode === 'open') ? 0 : cBays * 2 * 2 * Math.sqrt(cBay * cBay + d.eaves * d.eaves);
      var cN = cBays * panels * 2 + ((d.wallMode === 'open') ? 0 : cBays * 4);
      push('כבל פלדה 8 מ"מ', (cRoof + cWall) * w, "מ'",
        BP.tt('ייצוב רוח — כבלים בגג ובקירות', 'สายเคเบิลค้ำยัน', 'كابلات تثبيت') + ' \u00b7 ' + cN);
      push('מותחן כבל', cN, "יח'", '');
    } else if (d.bracing) {
      // One braced bay at each end, or the single bay if that is all there
      // is: cross bracing in the roof plane and in both side walls.
      var bays = Math.min(2, Math.max(1, g.bays));
      var bay = g.actualBay;
      var roofBrace = bays * 2 * Math.sqrt(bay * bay + d.span * d.span);
      var wallBrace = (d.wallMode === 'open') ? 0
        : bays * 2 * 2 * Math.sqrt(bay * bay + d.eaves * d.eaves);
      var braceLen = roofBrace + wallBrace;
      push(d.girtProfile, braceLen * w, "מ'",
        BP.tt('ייצוב רוח — גג וקירות', 'ค้ำยันลม', 'تثبيت الرياح') + ' \u00b7 ' +
        bays + ' ' + BP.tt('משבצות מיוצבות', 'ช่วงค้ำยัน', 'حقول مثبتة'));
    }

    if (!d.colExisting) {
      push('פלטת בסיס', g.cols, "יח'", '');
      push('בורג עיגון', g.cols * 4, "יח'", BP.tt('4 לעמוד', '4 ต่อเสา', '4 لكل عمود'));
    }
    if (d.gutter && d.roofClad !== 'none') {
      push('מרזב', 2 * d.length, "מ'", '');
      push('צינור ניקוז', Math.max(2, Math.ceil(d.length / 12) * 2), "יח'", '');
    }
    // Foundation under the frame, always poured with a shed.
    var fa = BP.slabArea(p);
    var floorDone = wantSlab && BP.surfaceLines(d, fa, w, push, '');
    if (wantSlab && !floorDone) push('בטון ב-30', fa * d.slabTh * w, 'מ"ק', BP.tt('רצפה', 'พื้น', 'أرضية'));
    if (d.footings && !d.colExisting) {
      var ft = BP.footing(d);
      push('בטון ב-30', ft.volAll * w, 'מ"ק',
        ft.n + ' ' + BP.tt('בסיסי עמוד', 'ฐานเสา', 'قواعد أعمدة') + ' ' +
        BP.n1(d.footW) + '\u00d7' + BP.n1(d.footW) + '\u00d7' + BP.n1(d.footD) + ' ' + BP.dsp("מ'"));
      pushPadSteel(ft.n, d.footW, d.footD);
    }
    if (d.skylights > 0 && d.roofClad !== 'none') {
      var skyA = (d.skylights * (d.length / (d.skylights * 2 + 1))) * g.rafterLen * 2;
      push('לוח סקיילייט', skyA * w, 'מ"ר', d.skylights + ' ' + BP.tt('רצועות', 'แถบ', 'شرائط'));
    }
    if (d.leanTo > 0) {
      var lRaf = d.leanTo / Math.cos(Math.max(4, d.pitch * 0.6) * Math.PI / 180);
      push(d.rafterProfile, g.frames * lRaf * w, "מ'", BP.tt('סככת צד', 'เพิงข้าง', 'جناح جانبي'));
      push(d.colProfile, g.frames * d.eaves * 0.85 * w, "מ'", BP.tt('עמודי סככת צד', 'เสาเพิง', 'أعمدة الجناح'));
      if (d.roofClad !== 'none') {
        push(d.roofClad, d.length * lRaf * w, 'מ"ר', BP.tt('גג סככת צד', 'หลังคาเพิง', 'سقف الجناح'));
      }
    }
    if (d.mezz > 0) {
      push(d.rafterProfile, (g.bays + 1) * d.mezz * w, "מ'", BP.tt('קורות גלריה', 'คานชั้นลอย', 'روافد الميزانين'));
      push('רשת פלדה Q188', Math.ceil(d.length * d.mezz / (6 * 2.35) * 1.1), "יח'",
        BP.tt('רצפת גלריה', 'พื้นชั้นลอย', 'أرضية الميزانين'));
    }
    if (d.door) push('שער הזזה', 1, "יח'", BP.n1(d.doorW) + '\u00d7' + BP.n1(d.doorH) + ' ' + BP.dsp("מ'"));
    if (d.fence) {
      var per = 2 * ((d.length + d.fenceOff * 2) + (d.span + d.fenceOff * 2));
      push('עמוד גדר', Math.ceil(per / 2.5), "יח'", BP.n1(d.fenceH) + ' ' + BP.dsp("מ'"));
      push('רשת גדר', per, "מ'", BP.n1(d.fenceH) + ' ' + BP.dsp("מ'") + ' ' + BP.tt('גובה', 'สูง', 'ارتفاع'));
    }
    if (wantSlab && !floorDone) pushSlabSteel(fa, BP.tt('רצפה', 'พื้น', 'أرضية'));
    (p.extras || []).forEach(function (e) { push(e.name, e.qty, e.unit, ''); });
    componentLines(p).forEach(function (l) { push(l.name, l.qty, l.unit, l.note, l.grp); });
    return out;
  };

  // Gates and accommodation contribute to the same bill of quantities as the
  // structure. Keeping them in separate documents is how a client ends up
  // with three quotes for one job and no total.
  function componentLines(p) {
    var out = [];
    if (typeof Gates !== 'undefined') {
      (p.gates || []).forEach(function (g, i) {
        Gates.takeoff(g).forEach(function (l) {
          var gname = g.name || (BP.tt('שער','ประตู','بوابة') + ' ' + (i+1));
          out.push({ name: l.name, qty: l.qty, unit: l.unit, grp: gname,
                     note: gname + (l.note ? ' \u00b7 ' + l.note : '') });
        });
      });
    }
    if (typeof LivingUnit !== 'undefined' && p.living && p.living.people) {
      LivingUnit.takeoff(p.living).forEach(function (l) {
        out.push({ name: l.name, qty: l.qty, unit: l.unit, grp: BP.tt('מגורים','ที่พัก','سكن'),
                   note: BP.tt('מגורים','ที่พัก','سكن') + (l.note ? ' \u00b7 ' + l.note : '') });
      });
    }
    // Free elements: a member is billed by its profile length; a box by
    // its material — concrete by volume, block wall by the two long faces'
    // area. A box with no material is drawn and not billed.
    var w = 1 + (p.dims.waste || 0) / 100;
    (p.free || []).forEach(function (f) {
      var tag = f.name || BP.tt('אלמנט חופשי', 'ชิ้นส่วนอิสระ', 'عنصر حر');
      var fg = BP.tt('אלמנטים חופשיים', 'ชิ้นส่วนอิสระ', 'عناصر حرة');
      if (f.kind === 'member') {
        if (f.profile) out.push({ name: f.profile, qty: f.l * w, unit: "מ'", note: tag, grp: fg });
      } else if (f.material === 'concrete') {
        out.push({ name: 'בטון ב-30', qty: f.l * f.w * f.h, unit: 'מ"ק', note: tag, grp: fg });   // CATALOGUE KEY
      } else if (f.material === 'block') {
        out.push({ name: 'בלוק בטון 20 ס"מ', qty: f.l * f.h * w, unit: 'מ"ר', note: tag, grp: fg });   // CATALOGUE KEY
      }
    });
    return out;
  }

  // Does this bill of quantities make sense? Arithmetic can be right and the
  // answer still absurd — a decimal point in a span, a footing depth read as
  // centimetres, a profile the reader invented. These are the checks a
  // person does by eye before sending a quote, written down.
  BP.boqChecks = function boqChecks(p, rows) {
    var w = [];
    var area = 0;
    if (p.source === 'plan') {
      (p.models || []).forEach(function (m) {
        var f = m && m.frame; if (!f || !f.x || !f.y || f.x.length < 2 || f.y.length < 2) return;
        var xs = f.x.map(function (a) { return a.p; }), ys = f.y.map(function (a) { return a.p; });
        area += (Math.max.apply(null, xs) - Math.min.apply(null, xs)) *
                (Math.max.apply(null, ys) - Math.min.apply(null, ys));
      });
    } else if (p.dims) { area = (p.dims.span || 0) * (p.dims.length || 0); }

    var kg = 0, priced = 0, unpriced = [];
    rows.forEach(function (r) {
      kg += r.kg || 0;
      if (BP.linePrice(r) > 0) priced++; else unpriced.push(r.name);
    });

    // A light steel shed runs roughly 10-40 kg of steel per square metre of
    // footprint. Outside that, something was read wrong — most often a
    // length in centimetres treated as metres, or the reverse.
    if (area > 0 && kg > 0) {
      var per = kg / area;
      if (per < 6) w.push(BP.tt('משקל הפלדה נמוך מהמצופה', 'เหล็กน้อยผิดปกติ', 'الفولاذ أقل من المتوقع') +
        ' \u2014 ' + BP.n1(per) + ' ' + BP.tt('ק"ג למ"ר', 'กก./ตร.ม.', 'كغ/م²') + ' (' +
        BP.tt('מצופה 10-40', 'ปกติ 10-40', 'المتوقع 10-40') + ')');
      else if (per > 60) w.push(BP.tt('משקל הפלדה גבוה מהמצופה', 'เหล็กมากผิดปกติ', 'الفولاذ أعلى من المتوقع') +
        ' \u2014 ' + BP.n1(per) + ' ' + BP.tt('ק"ג למ"ר', 'กก./ตร.ม.', 'كغ/م²'));
    }
    if (unpriced.length) w.push(BP.tt('אין מחיר בקטלוג ל', 'ไม่มีราคาสำหรับ', 'لا يوجد سعر لـ') +
      ': ' + unpriced.slice(0, 4).map(BP.dsp).join(', ') + (unpriced.length > 4 ? ' \u2026' : ''));
    if (!rows.length) w.push(BP.tt('כתב הכמויות ריק', 'รายการว่าง', 'قائمة فارغة'));

    // Footings and columns come from different parts of a drawing, so a
    // mismatch means one of them was misread.
    if (p.source === 'plan') {
      (p.models || []).forEach(function (m) {
        var f = m && m.frame; if (!f || typeof Frame === 'undefined' || !Frame.takeoff) return;
        var T = Frame.takeoff(f);
        var nCols = (f.x || []).length * (f.y || []).length;
        if (T.footings && nCols && T.footings !== nCols) {
          w.push(BP.tt('מספר היסודות שונה ממספר העמודים', 'จำนวนฐานไม่ตรงกับเสา', 'عدد الأساسات لا يطابق الأعمدة') +
            ' \u2014 ' + T.footings + ' / ' + nCols);
        }
        if (f.foot && f.foot.w > 0 && (f.foot.w < 0.4 || f.foot.w > 4)) {
          w.push(BP.tt('מידת יסוד חריגה', 'ขนาดฐานผิดปกติ', 'مقاس أساس غير معتاد') + ' \u2014 ' + BP.n1(f.foot.w) + ' m');
        }
      });
    }
    return w;
  };

  // Cheaper items in the catalogue of the same kind and a similar weight
  // class. Not an engineering recommendation — a purchasing one: the section
  // still has to be checked before it is swapped.
  BP.altProfiles = function altProfiles(name, limit) {
    var pr = BP.profByName(name);
    if (!pr || !pr.kgPerM || !(pr.price > 0)) return [];
    return (BP.C.profiles || []).filter(function (x) {
      return x.group === pr.group && x.name !== pr.name && x.kgPerM && x.price > 0 &&
        x.kgPerM >= pr.kgPerM * 0.95 && x.kgPerM <= pr.kgPerM * 1.25 && x.price < pr.price;
    }).sort(function (a, b) { return a.price - b.price; }).slice(0, limit || 2)
      .map(function (x) {
        return { name: x.name, price: x.price, kgPerM: x.kgPerM,
                 saveRatio: (pr.price - x.price) / pr.price };
      });
  };

  // ── your edits on top of the computed bill ──────────────────────────
  // BP.takeoff stays what every reader calls — the tab, the totals, print,
  // the transfer to orders — and now returns the bill AS EDITED: lines you
  // left out are gone, quantities and prices you set are used, your own
  // lines are in. BP.takeoffAll returns every line with its status, for the
  // editor. A computed line is known by a key that survives the numbers in
  // its note changing (a wall growing from 35.8 to 36.1 m must not undo the
  // decision to leave it out).
  var takeoffCalc = BP.takeoff;
  BP.takeoffCalc = takeoffCalc;
  BP.boqKey = function boqKey(r) {
    var head = String(r.note || '').split(' \u00b7 ').slice(0, 2).join(' \u00b7 ');
    return r.name + '|' + head.replace(/[0-9.,\u00d7]+/g, '#').replace(/\s+/g, ' ').trim();
  };
  BP.takeoffAll = function takeoffAll(p) {
    var raw = takeoffCalc(p), B = p.boq || { ex: [], exG: [], ov: [], add: [] };
    var main = p.source === 'plan' ? BP.tt('לפי תוכנית', 'ตามแบบ', 'حسب المخطط') : BP.tt('מבנה', 'โครงสร้าง', 'الهيكل');
    var extraG = BP.tt('תוספות מהתוכנית', 'เพิ่มจากแบบ', 'إضافات من المخطط');
    var planNames = {};
    (p.extras || []).forEach(function (e) { if (e.plan) planNames[e.name] = 1; });
    var seen = {}, out = [];
    raw.forEach(function (r) {
      var k = BP.boqKey(r);
      seen[k] = (seen[k] || 0) + 1;
      if (seen[k] > 1) k += '#' + seen[k];
      var grp = r.grp || (planNames[r.name] && !r.note ? extraG : main);
      var ov = null;
      (B.ov || []).forEach(function (o) { if (o.k === k) ov = o; });
      var qty = (ov && ov.qty != null) ? ov.qty : r.qty;
      out.push({ key: k, src: 'calc', name: r.name, unit: r.unit, note: r.note || '', grp: grp,
                 calcQty: r.qty, qty: qty, qtySet: !!(ov && ov.qty != null),
                 kg: r.qty > 0 ? (r.kg || 0) * qty / r.qty : 0,
                 price: (ov && ov.price != null) ? ov.price : null,
                 excluded: B.ex.indexOf(k) >= 0 || B.exG.indexOf(grp) >= 0 });
    });
    var own = BP.tt('תוספות', 'รายการเพิ่ม', 'إضافات');
    (B.add || []).forEach(function (a) {
      var grp = a.grp || own;
      out.push({ key: 'add:' + a.id, id: a.id, src: 'add', name: a.name, unit: a.unit, note: a.note || '', grp: grp,
                 calcQty: null, qty: a.qty, qtySet: false, kg: 0,
                 price: a.price != null ? a.price : null,
                 excluded: !!a.off || B.exG.indexOf(grp) >= 0 });
    });
    return out;
  };
  BP.takeoff = function takeoff(p) {
    return BP.takeoffAll(p).filter(function (r) { return !r.excluded && r.qty > 0; }).map(function (r) {
      var o = { name: r.name, qty: r.qty, unit: r.unit, kg: r.kg, note: r.note };
      if (r.price != null) o.price = r.price;
      return o;
    });
  };

  // A price set on the line wins over the catalogue's — the catalogue is not
  // changed by it.
  BP.linePrice = function linePrice(r) {
    if (r && r.price != null && r.price >= 0) return r.price;
    var pr = BP.profByName(r.name);
    return (pr && pr.price > 0) ? pr.price : 0;
  };
  BP.takeoffTotals = function takeoffTotals(rows) {
    var cost = 0, kg = 0, unpriced = 0;
    rows.forEach(function (r) {
      var pr = BP.linePrice(r);
      if (pr > 0) cost += r.qty * pr; else unpriced++;
      kg += r.kg || 0;
    });
    return { cost: cost, kg: kg, unpriced: unpriced };
  };


})(BuildPlanInternals);
