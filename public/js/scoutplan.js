/* scoutplan.js — pest-scouting season planner and per-dunam pricing (Dec 2026)
 *
 * Plans a pest scout's season across crops and prices it as a closed price:
 *   sampling key      = per crop: dunams one sample point stands for (two trees
 *                       checked speak for the block around them), minutes per
 *                       point (check + walk to the next), targeted points per
 *                       visit at known hot spots, plants checked per point
 *   points per visit  = ⌈area ÷ dunams per point⌉ (random) + targeted points
 *   hours per visit   = fixed hours (travel, report) + points × minutes ÷ 60
 *   ₪ per dunam/visit = hours per visit × hourly cost × (1 + margin) ÷ area
 *   closed price      = season hours × hourly cost × (1 + margin)
 *
 * Each crop row has a crop period (start → harvest start), set by two dates
 * or by its length in days, and a list of sub-bars ("פסים") under it: named,
 * added and removed freely. A sub-bar is either tied to the crop period
 * (auto) or has its own dates, and is either priced (₪ — a monitoring window
 * the scout is paid for) or a note shown on the chart only. While several
 * priced sub-bars are active in one week the visit is shared and runs longer
 * by the `ovl` factor (dates: lesser date moth Apr–Jun + spider mite May–Jul).
 * Auto sub-bar windows per crop model:
 *   field  — planting + `pre` days → harvest start + `post`
 *   vine   — 15 cm shoots → harvest start + `post`
 *   win    — flowering → end of harvest (orchards such as mango)
 *   dates  — the crop period itself
 * Under the chart a strip shows dunams under priced monitoring per week (what
 * is being sold — a dunam of dates costs less scout time than one of field
 * crops, so it differs from the hours chart). Tapping any week drops a cursor
 * across all three and lists that week's crops, dunams, hours and scouts.
 * Two ways to price (params.mode):
 *   hour   — closed price = season hours × hourly cost × (1 + margin)
 *   dunam  — each row has a rate per dunam and its own billing basis
 *            (row.bill: 'mon' = months with monitoring, 'year' = all 12
 *            months whatever is active, 'season' = once a season). The
 *            branch panel sets rate, basis and visits for every row of a
 *            branch at once (גד״ש 5 × 12, כרם 15 × months, מטעים 10 ...).
 *            (legacy params.per: per month of
 *            monitoring, or per season); closed price = rate × area (× the
 *            calendar months its priced sub-bars touch). The hourly rate is
 *            then a result: closed price ÷ season hours.
 * Either way the year's vehicle cost (params.veh × params.cars, ~₪70,000 a
 * car) is set against the income to show what is left, in total and per hour.
 * Active dunams from the satellite (🛰️ panel): for the field-crop plots of
 * the chosen farms, each plot's Sentinel-2 NDVI series over a period (the
 * season before the plan's, by default) says whether it was grown: active
 * when its peak NDVI ≥ peak and rises ≥ rise over its own low, with the
 * green spell (first and last date above half way) as its season. The series
 * come from the satellite screen's cache, appData/shorashim-sentinel-<farmId>
 * (satellite.js); missing ones are fetched with the same sentinelNdvi
 * function and merged back into that cache the same way. Totals by crop can
 * then replace the plan's areas, and optionally its dates.
 * The weekly load chart is compared with one scout's capacity
 * (hours per day × days per week) to say how many scouts the peak needs.
 * Crop types beyond the built-in ones are added in the screen and kept with
 * the plan (custom).
 *
 * DATA  appData/shorashim-scout-plan-YYYY (operator+ reads and writes;
 *       YYYY = the season's start year, season = 1 Sep YYYY – 31 Aug YYYY+1)
 *   { params: {mode, per, rate, fix, mg, veh, cars, hpd, pre, post, ovl, dps},
 *     custom: [{ k, name, m, dpp, min, hot, plants, cyc, pests }],
 *     rows: [{ id, t, label, on, area, rate, bill, dpp, min, hot, plants, vpw, plant, harv, start, end, cs, ce,
 *              subs: [{ id, name, auto, pr, s, e }] }] }
 *   crop period keys per model: field plant→harv, vine start→harv, win start→end, dates cs→ce
 */
var ScoutPlan = (function () {
  'use strict';

  var KEY_PREFIX = 'shorashim-scout-plan-';
  var DAY = 864e5, NW = 52, SPAN = NW * 7;
  var COL = { date: '#b8661a', field: '#3e7b3a', vine: '#7a3d7e', mango: '#d9822b' };
  var MODEL_G = { field: 'field', vine: 'vine', win: 'mango', dates: 'date' };
  var SPANK = { field: ['plant', 'harv'], vine: ['start', 'harv'], win: ['start', 'end'], dates: ['cs', 'ce'] };
  var CUSTOM = [];
  // What each branch is charged, as agreed per dunam (₪): rate, billing basis, visits a week.
  var BR_DEF = { field: { rate: 5, bill: 'year', vpw: 1 }, vine: { rate: 15, bill: 'mon', vpw: 1 }, mango: { rate: 10, bill: 'mon', vpw: 0.5 } };
  var BILLS = ['mon', 'year', 'season'];
  var ui = { y: seasonOf(new Date()), data: null, dirty: false, addT: 'potato', open: {}, cf: null, cw: null, sat: null };
  var SAT_PREFIX = 'shorashim-sentinel-', SAT_KEEP_DAYS = 760;
  var TREE_CROPS = ['תמר', 'מנגו', 'גפן', 'פרדס', 'אבוקדו', 'זית', 'רימון']; // DATA KEY: app crop_type values that are orchards
  var APP_TO_TYPE = { 'בצל': 'onion', 'שום': 'garlic', 'תירס': 'corn', 'תפו״א': 'potato', 'תפוח אדמה': 'potato', 'דלעת': 'pumpkin' }; // DATA KEY

  function tt(he, th, ar) {
    var lang = (typeof currentLang !== 'undefined') ? currentLang : 'he';
    if (lang === 'th') return th || he;
    if (lang === 'ar') return ar || he;
    return he;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(m) { if (typeof showToast === 'function') showToast(m); }
  function role() { return (window.currentUser || {}).role; }
  function isMgr() { return role() === 'admin' || role() === 'operator'; }
  function money(n) { return '₪' + Math.round(Number(n) || 0).toLocaleString('he-IL'); }
  function num(n, d) { return (Number(n) || 0).toLocaleString('he-IL', { maximumFractionDigits: d == null ? 1 : d }); }
  function seasonOf(d) { return d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1; }
  function S0() { return Date.UTC(ui.y, 8, 1); }
  function off(iso) { var t = Date.parse(iso); return isNaN(t) ? 0 : Math.round((t - S0()) / DAY); }
  function toIso(d) { return new Date(S0() + d * DAY).toISOString().slice(0, 10); }
  function dm(d) { var t = new Date(S0() + d * DAY); return t.getUTCDate() + '.' + (t.getUTCMonth() + 1); }
  function iso(y, m, d) { return y + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d; }
  function addDays(s, n) { var t = Date.parse(s); return isNaN(t) ? s : new Date(t + (Number(n) || 0) * DAY).toISOString().slice(0, 10); }
  function uid() { return Date.now() + Math.floor(Math.random() * 100000); }

  // Crop types. `m` is the window model; dpp/min/hot/plants are the default sampling key.
  function types() {
    var T = {
      date:    { m: 'dates', dpp: 10, min: 13, hot: 2, plants: 2, name: tt('תמר מג׳הול', 'อินทผลัม เมดจูล', 'تمر مجهول'), pests: tt('עש התמר הקטן, אקרית קורים', 'มอดอินทผลัมเล็ก, ไรแมงมุม', 'عثة التمر الصغرى، العنكبوت الأحمر') },
      vine:    { m: 'vine',  dpp: 4, min: 15, hot: 2, plants: 5, cyc: 76, name: tt('ענבים', 'องุ่น', 'عنب'), pests: tt('עש האשכולות, אקריות, תריפסים, כנימות קמחיות', 'หนอนพวงองุ่น, ไร, เพลี้ยไฟ, เพลี้ยแป้ง', 'عثة العنقود، أكاروسات، تريبس، بق دقيقي') },
      mango:   { m: 'win',   dpp: 5, min: 16, hot: 2, plants: 2, cyc: 180, name: tt('מנגו', 'มะม่วง', 'مانجو'), pests: tt('תריפסים, כנימות, זבוב הפירות', 'เพลี้ยไฟ, เพลี้ย, แมลงวันผลไม้', 'تريبس، حشرات قشرية، ذبابة الفاكهة') },
      pumpkin: { m: 'field', dpp: 5, min: 12, hot: 2, plants: 10, cyc: 100, name: tt('דלעת', 'ฟักทอง', 'قرع'), pests: tt('כנימת עש הטבק, כנימות עלה, אקריות, זחלים', 'แมลงหวี่ขาว, เพลี้ยอ่อน, ไร, หนอน', 'ذبابة بيضاء، من، أكاروسات، يرقات') },
      onion:   { m: 'field', dpp: 5, min: 10, hot: 2, plants: 20, cyc: 170, name: tt('בצל', 'หอมหัวใหญ่', 'بصل'), pests: tt('תריפסים, זבוב הבצל', 'เพลี้ยไฟ, แมลงวันหอม', 'تريبس، ذبابة البصل') },
      corn:    { m: 'field', dpp: 5, min: 13, hot: 2, plants: 10, cyc: 95, name: tt('תירס', 'ข้าวโพด', 'ذرة'), pests: tt('ספודופטרה, נובר התירס, כנימות', 'หนอนกระทู้, หนอนเจาะลำต้น, เพลี้ย', 'دودة الحشد، حفار الذرة، من') },
      potato:  { m: 'field', dpp: 5, min: 11, hot: 2, plants: 10, cyc: 110, name: tt('תפוח אדמה', 'มันฝรั่ง', 'بطاطا'), pests: tt('עש תפוח האדמה, כנימות, מנהרנים', 'มอดมันฝรั่ง, เพลี้ย, หนอนชอนใบ', 'عثة البطاطا، من، صانعات الأنفاق') },
      garlic:  { m: 'field', dpp: 5, min: 10, hot: 2, plants: 20, cyc: 200, name: tt('שום', 'กระเทียม', 'ثوم'), pests: tt('תריפסים, אקריות', 'เพลี้ยไฟ, ไร', 'تريبس، أكاروسات') }
    };
    CUSTOM.forEach(function (c) { if (SPANK[c.m]) T[c.k] = { m: c.m, dpp: Number(c.dpp) || 5, min: Number(c.min) || 12, hot: Number(c.hot) || 0, plants: Number(c.plants) || 2, cyc: Number(c.cyc) || 100, name: c.name, pests: c.pests || '', custom: true }; });
    Object.keys(T).forEach(function (k) { T[k].g = MODEL_G[T[k].m]; });
    return T;
  }
  function billOf(r) { return BILLS.indexOf(r.bill) >= 0 ? r.bill : (ui.data && ui.data.params.per === 'season' ? 'season' : 'mon'); }
  function billName(b) {
    return { mon: tt('חודשי ניטור', 'เดือนที่ติดตาม', 'أشهر الرصد'), year: tt('12 חודשים קבוע', '12 เดือนคงที่', '12 شهراً ثابتة'), season: tt('פעם בעונה', 'ครั้งต่อฤดู', 'مرة بالموسم') }[b];
  }
  function grpName(g) {
    return { date: tt('תמרים', 'อินทผลัม', 'تمور'), field: tt('גד״ש', 'พืชไร่', 'محاصيل حقلية'), vine: tt('כרם', 'ไร่องุ่น', 'كرم'), mango: tt('מטעים', 'สวนผลไม้', 'بساتين') }[g] || g;
  }
  function modelName(m) {
    return { field: tt('גד״ש — משתילה עד קטיף', 'พืชไร่ — ปลูกถึงเก็บ', 'حقلي — من الزراعة للقطف'), win: tt('מטע — מפריחה עד סוף קטיף', 'สวน — ออกดอกถึงเก็บเสร็จ', 'بستان — من الإزهار لنهاية القطف'),
      vine: tt('כרם — מלבלוב עד בציר', 'องุ่น — แตกยอดถึงเก็บ', 'كرم — من البراعم للقطاف'), dates: tt('תמרים — מאבקה עד קטיף', 'อินทผลัม — ผสมเกสรถึงเก็บ', 'تمور — من التلقيح للقطف') }[m];
  }
  function spanKeys(r) { return SPANK[types()[r.t].m]; }
  function cropLen(r) { var k = spanKeys(r), d = Math.round((Date.parse(r[k[1]]) - Date.parse(r[k[0]])) / DAY); return isNaN(d) ? 0 : d; }

  function autoSub() { return { id: uid(), name: tt('ניטור שבועי', 'ติดตามรายสัปดาห์', 'رصد أسبوعي'), auto: true, pr: true }; }
  function newRow(t) {
    var y = ui.y, T = types()[t] || types().potato, r = { id: uid(), t: t, label: '', on: true, area: 100, dpp: T.dpp, min: T.min, hot: T.hot, plants: T.plants, vpw: 1 };
    var bd = BR_DEF[MODEL_G[T.m]];
    // a new row joins its branch: same rate, basis and visits as the rows already there, else the agreed default
    var sib = ui.data && ui.data.rows.filter(function (x) { return types()[x.t] && types()[x.t].g === MODEL_G[T.m]; })[0];
    if (sib) { r.rate = sib.rate; r.bill = sib.bill; r.vpw = sib.vpw; }
    else if (bd) { r.rate = bd.rate; r.bill = bd.bill; r.vpw = bd.vpw; }
    if (T.m === 'dates') {
      r.cs = iso(y + 1, 2, 20); r.ce = iso(y + 1, 8, 15);
      r.subs = [{ id: uid(), name: tt('עש התמר הקטן', 'มอดอินทผลัมเล็ก', 'عثة التمر الصغرى'), auto: false, pr: true, s: iso(y + 1, 4, 1), e: iso(y + 1, 6, 30) },
                { id: uid(), name: tt('אקרית קורים', 'ไรแมงมุม', 'العنكبوت الأحمر'), auto: false, pr: true, s: iso(y + 1, 5, 1), e: iso(y + 1, 7, 31) }];
      return r;
    }
    if (T.m === 'vine') { r.start = iso(y + 1, 3, 10); r.harv = addDays(r.start, T.cyc || 76); }
    else if (T.m === 'win') { r.start = iso(y + 1, 2, 15); r.end = addDays(r.start, T.cyc || 180); }
    else { r.plant = iso(y, 10, 1); r.harv = addDays(r.plant, T.cyc || 100); }
    r.subs = [autoSub()];
    return r;
  }
  // Sample season, to be replaced with real areas and dates.
  function defaults() {
    var y = ui.y;
    function mk(t, o) {
      var r = newRow(t); Object.keys(o).forEach(function (k) { r[k] = o[k]; });
      if (o.plant) r.harv = addDays(o.plant, types()[t].cyc || 100);
      return r;
    }
    return {
      params: { mode: 'hour', per: 'month', rate: 180, fix: 0.75, mg: 15, veh: 70000, cars: 1, hpd: 8, pre: 14, post: 7, ovl: 1.35, dps: 5 },
      custom: CUSTOM,
      rows: [
        mk('date', { area: 400 }),
        mk('vine', { area: 100 }),
        mk('mango', { area: 100 }),
        mk('pumpkin', { area: 100, plant: iso(y, 9, 5) }),
        mk('onion', { area: 150, plant: iso(y, 10, 20) }),
        mk('corn', { area: 200, plant: iso(y + 1, 2, 15) }),
        mk('potato', { area: 150, plant: iso(y, 10, 1) }),
        mk('garlic', { area: 50, plant: iso(y, 10, 15) })
      ]
    };
  }
  function norm(d) {
    CUSTOM = (d && Array.isArray(d.custom)) ? d.custom.filter(function (c) { return c && c.k && SPANK[c.m]; }) : CUSTOM;
    var def = defaults();
    if (!d || typeof d !== 'object' || !Array.isArray(d.rows)) return def;
    var p = {}; Object.keys(def.params).forEach(function (k) {
      if (typeof def.params[k] === 'string') { p[k] = d.params && typeof d.params[k] === 'string' ? d.params[k] : def.params[k]; return; }
      var v = d.params && Number(d.params[k]); p[k] = (v || v === 0) && !isNaN(v) ? v : def.params[k];
    });
    var T = types();
    var rows = d.rows.filter(function (r) { return r && T[r.t]; });
    // Plans saved before crop periods and sub-bars: field rows kept a cycle
    // length, dates rows kept their two pest windows as ms/me and as/ae.
    rows.forEach(function (r) {
      var m = T[r.t].m;
      // Plans saved before the sampling key held one dunams-per-hour figure.
      if (r.dpp == null) {
        var TT = T[r.t]; r.dpp = TT.dpp; r.plants = TT.plants; r.hot = TT.hot;
        r.min = Number(r.prod) ? Math.round(60 * r.dpp / Number(r.prod) * 10) / 10 : TT.min;
      }
      if (BILLS.indexOf(r.bill) < 0) {
        var bd = BR_DEF[MODEL_G[m]];
        if (bd) { r.rate = bd.rate; r.bill = bd.bill; r.vpw = bd.vpw; }
        else r.bill = d.params && d.params.per === 'season' ? 'season' : 'mon';
      }
      if (m === 'field' && !r.harv && r.plant) r.harv = addDays(r.plant, Number(r.cyc) || T[r.t].cyc || 100);
      if (m === 'dates' && !r.cs) { var n = newRow('date'); r.cs = n.cs; r.ce = n.ce; }
      if (!Array.isArray(r.subs)) {
        if (m === 'dates') {
          var nd = newRow('date').subs;
          if (r.ms) { nd[0].s = r.ms; nd[0].e = r.me; }
          if (r.as) { nd[1].s = r.as; nd[1].e = r.ae; }
          r.subs = nd;
        } else r.subs = [autoSub()];
      }
    });
    return { params: p, custom: CUSTOM, rows: rows };
  }

  function load() {
    ui.dirty = false; ui.cf = null; ui.cw = null;
    if (typeof DB === 'undefined') { ui.data = defaults(); ui.saved = false; return Promise.resolve(); }
    return DB.read(KEY_PREFIX + ui.y).then(function (res) { ui.saved = !!(res && res.data); ui.data = norm(res && res.data); });
  }
  function save() {
    if (!isMgr() || typeof DB === 'undefined') return;
    ui.data.custom = CUSTOM;
    DB.save(KEY_PREFIX + ui.y, JSON.parse(JSON.stringify(ui.data)));
    ui.dirty = false; ui.saved = true;
    var b = document.getElementById('spSave'); if (b) b.classList.remove('hot');
    toast('✅ ' + tt('התוכנית נשמרה', 'บันทึกแผนแล้ว', 'تم حفظ الخطة'));
  }

  // ── model ──
  function autoSpan(r) {
    var P = ui.data.params, m = types()[r.t].m;
    if (m === 'field') return [off(r.plant) + P.pre, off(r.harv) + P.post];
    if (m === 'vine') return [off(r.start), off(r.harv) + P.post];
    if (m === 'win') return [off(r.start), off(r.end)];
    return [off(r.cs), off(r.ce)];
  }
  function subSpan(r, sb) { return sb.auto ? autoSpan(r) : [off(sb.s), off(sb.e)]; }
  function ivs(r) { return (r.subs || []).filter(function (sb) { return sb.pr; }).map(function (sb) { var x = subSpan(r, sb); return [x[0], x[1], sb.name || '']; }); }
  function calc(r) {
    var P = ui.data.params, iv = ivs(r), wk = [], weeks = 0, visits = 0, area = Number(r.area) || 0;
    var pts = (area > 0 ? Math.ceil(area / Math.max(0.1, Number(r.dpp) || 0)) : 0) + (Number(r.hot) || 0);
    var field = pts * (Number(r.min) || 0) / 60, hv = P.fix + field, vpw = Number(r.vpw) || 0;
    for (var w = 0; w < NW; w++) {
      var a = w * 7, b = a + 6, n = iv.filter(function (x) { return x[0] <= b && x[1] >= a; }).length;
      wk.push(n ? (P.fix + field * (1 + (n - 1) * (P.ovl - 1))) * vpw : 0);
      if (n) { weeks++; visits += vpw; }
    }
    // calendar months that hold at least one monitored week: what a monthly rate is billed for
    var mset = {};
    wk.forEach(function (v, j) { if (v) { var t = new Date(S0() + (j * 7 + 3) * DAY); mset[t.getUTCFullYear() * 12 + t.getUTCMonth()] = 1; } });
    var months = Object.keys(mset).length;
    var hrs = wk.reduce(function (s, v) { return s + v; }, 0), k = P.rate * (1 + P.mg / 100), price, pdv;
    var bill = billOf(r), bm = bill === 'year' ? 12 : bill === 'season' ? (hrs ? 1 : 0) : months;
    if (P.mode === 'dunam') {
      price = (Number(r.rate) || 0) * area * bm;
      pdv = visits && area ? price / visits / area : 0;
    } else { price = hrs * k; pdv = area ? hv * k / area : 0; }
    var pd = area ? price / area : 0;
    return { pts: pts, dph: field ? area / field : 0, iv: iv, wk: wk, weeks: weeks, visits: visits, hv: hv, hrs: hrs, price: price, pdv: pdv, pd: pd,
      months: months, bill: bill, bm: bm, hourly: hrs ? price / hrs : 0, rateEff: bill === 'season' ? pd : (bm ? pd / bm : 0) };
  }
  function rowName(r) { var n = types()[r.t].name; return r.label ? n + ' — ' + r.label : n; }
  function ivText(iv) { return iv.map(function (x) { return (x[2] ? x[2] + ' ' : '') + dm(x[0]) + '–' + dm(x[1]); }).join(', '); }

  // ── view ──
  function ensureCss() {
    if (document.getElementById('spCss')) return;
    var st = document.createElement('style');
    st.id = 'spCss';
    st.textContent =
      '.sp-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-top:3px solid #222;margin:6px 0 10px;}' +
      '.sp-kpi{padding:8px 10px;border-inline-start:1px solid #e2e0d8;}.sp-kpi:first-child{border-inline-start:0;padding-inline-start:0;}' +
      '.sp-kpi b{display:block;font-size:1.45rem;font-weight:800;line-height:1.15;white-space:nowrap;}.sp-kpi span{font-size:.72rem;color:#666;}' +
      '.sp-econ{display:flex;flex-wrap:wrap;gap:6px 18px;background:#eef6f1;border:1px solid #cfe3d6;border-radius:8px;padding:8px 12px;margin:0 0 8px;font-size:.8rem;}.sp-econ b{font-size:.95rem;}.sp-econ .neg{color:#b3261e;}' +
      '.sp-sat{border:1.5px solid #cfe3d6;border-radius:12px;padding:10px 12px;margin:6px 0 10px;background:#f8fbf9;}' +
      '.sp-satf{display:flex;flex-wrap:wrap;gap:6px 14px;margin:8px 0;font-size:.8rem;}.sp-satf label{display:inline-flex;gap:4px;align-items:center;}' +
      '.sp-satp{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;}.sp-satp label{display:flex;flex-direction:column;font-size:.7rem;color:#555;gap:2px;}.sp-satp .form-input{margin:0;padding:6px 7px;font-size:.84rem;width:auto;}' +
      '.sp-sat .sp-tbl select.form-input{margin:0;padding:4px 6px;font-size:.78rem;width:auto;}.sp-satsub td{font-size:.7rem;color:#555;background:#fcfcfa;}' +
      '.sp-br{min-width:760px;}.sp-br td{white-space:nowrap;}.sp-dot{display:inline-block;width:10px;height:10px;border-radius:3px;margin-inline-end:6px;vertical-align:-1px;}.sp-bill{font-size:.72rem!important;padding:2px 4px!important;margin-top:3px;width:auto!important;}.sp-satprev{margin-top:10px;padding:10px;border:2px solid #2f6b4f;border-radius:10px;background:#f4faf6;}.sp-satprev .sp-tbl{min-width:640px;}.sp-up{color:#1b7a3a;}.sp-dn{color:#b3261e;}.sp-ghost{background:#fff!important;color:#333!important;border:1px solid #bbb!important;}' +
      '.sp-ins{background:#f6f5f0;border-inline-start:4px solid #b8661a;padding:8px 12px;font-size:.85rem;margin:0 0 10px;}' +
      '.sp-h{font-weight:800;font-size:.95rem;margin:14px 0 6px;}' +
      '.sp-row{display:grid;grid-template-columns:130px minmax(0,1fr);align-items:center;border-bottom:1px solid #eee;}' +
      '.sp-row .nm{font-size:.76rem;font-weight:600;padding:4px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
      '.sp-row.cl{cursor:pointer;}.sp-row.cl:hover{background:#faf8f2;}.sp-row .nm small{color:#999;font-weight:400;}' +
      '.sp-row.sub .nm{font-weight:400;padding-inline-start:16px;color:#555;}' +
      '.sp-trk{position:relative;height:30px;}.sp-row.sub .sp-trk{height:20px;}.sp-gl{position:absolute;top:0;bottom:0;border-inline-start:1px dashed #e4e4e4;}' +
      '.sp-mo{position:absolute;top:2px;font-size:.66rem;color:#777;padding-inline-start:3px;}' +
      '.sp-cb{position:absolute;top:2px;bottom:2px;border-radius:5px;opacity:.18;}' +
      '.sp-bar{position:absolute;border-radius:4px;color:#fff;font-size:.62rem;padding:0 4px;white-space:nowrap;overflow:hidden;}' +
      '.sp-bar.note{background:repeating-linear-gradient(135deg,#fff 0 4px,#f2efe8 4px 8px)!important;border:1.5px solid;color:#444;}' +
      '.sp-subs{background:#fcfbf7;border-inline-start:3px solid #e2e0d8;margin:0 0 6px;padding-bottom:6px;}' +
      '.sp-sed{display:flex;flex-wrap:wrap;gap:5px;align-items:center;padding:4px 8px;font-size:.7rem;color:#555;}' +
      '.sp-sed .form-input{margin:0;padding:5px 6px;font-size:.8rem;width:auto;}.sp-sed .nmI{width:150px;}' +
      '.sp-sed label{display:inline-flex;gap:3px;align-items:center;white-space:nowrap;}' +
      '.sp-cols{position:relative;height:110px;display:flex;align-items:flex-end;gap:1px;border-bottom:1px solid #222;}' +
      '.sp-cols.dun{height:70px;}.sp-cols[data-sp-cur],.sp-trk[data-sp-cur]{cursor:crosshair;}' +
      '.sp-cur{position:absolute;top:0;bottom:0;width:0;border-inline-start:2px solid #111;z-index:3;pointer-events:none;}' +
      '.sp-max{position:absolute;inset-inline-end:0;top:-15px;font-size:.64rem;color:#555;}' +
      '.sp-curbox{margin:8px 0 0;padding:8px 12px;background:#f6f5f0;border-radius:8px;font-size:.78rem;line-height:1.6;}.sp-curbox b{font-weight:800;}' +
      '.sp-curbox .ci{display:inline-block;margin-inline-end:12px;white-space:nowrap;}.sp-curbox .ci i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-inline-end:4px;}' +
      '.sp-col{flex:1;display:flex;flex-direction:column-reverse;height:100%;}.sp-col i{display:block;}' +
      '.sp-cap{position:absolute;inset-inline:0;border-top:2px dashed #e4002b;}.sp-cap em{position:absolute;inset-inline-end:0;top:-17px;font-size:.66rem;color:#e4002b;font-style:normal;background:#fff;padding:0 3px;}' +
      '.sp-leg{display:flex;flex-wrap:wrap;gap:10px;font-size:.7rem;color:#666;margin-top:6px;}.sp-leg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-inline-end:4px;vertical-align:-1px;}' +
      '.sp-par{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px 12px;background:#f6f5f0;border-radius:10px;padding:10px;}' +
      '.sp-par label{display:flex;flex-direction:column;font-size:.72rem;color:#555;gap:3px;}' +
      '.sp-par .form-input,.sp-tbl .form-input{margin:0;padding:6px 7px;font-size:.85rem;}' +
      '.sp-wrap{overflow:auto;border:1px solid #e2e0d8;border-radius:10px;margin:8px 0;}' +
      '.sp-tbl{width:100%;border-collapse:collapse;font-size:.76rem;min-width:1060px;}' +
      '.sp-tbl th{background:#eef2ee;font-weight:600;font-size:.68rem;color:#555;text-align:right;padding:6px;white-space:nowrap;}' +
      '.sp-tbl td{padding:5px 6px;border-top:1px solid #eee;vertical-align:middle;}.sp-tbl td.n{white-space:nowrap;font-variant-numeric:tabular-nums;text-align:left;}' +
      '.sp-tbl tr.off{opacity:.45;}.sp-tbl tfoot td{font-weight:800;border-top:2px solid #222;}' +
      '.sp-crop{border-inline-start:4px solid;padding-inline-start:6px;font-weight:800;}.sp-crop small{display:block;font-weight:400;color:#777;font-size:.66rem;max-width:22ch;}' +
      '.sp-win{display:grid;grid-template-columns:auto minmax(118px,1fr);gap:3px 5px;align-items:center;font-size:.68rem;color:#666;}' +
      '.sp-win .cw{grid-column:1/-1;font-size:.64rem;color:#999;}' +
      '.sp-tog{grid-column:1/-1;justify-self:start;border:1px solid #d7cfbf;background:#fff;border-radius:7px;padding:3px 8px;font-family:inherit;font-size:.7rem;cursor:pointer;color:#7a4a12;}' +
      '.sp-key{display:grid;grid-template-columns:repeat(2,minmax(64px,1fr));gap:3px 5px;font-size:.62rem;color:#666;min-width:150px;}' +
      '.sp-key label{display:flex;flex-direction:column;gap:1px;}.sp-key .form-input{padding:4px 5px;font-size:.8rem;}.sp-key .kd{grid-column:1/-1;font-size:.64rem;color:#2d6a4f;font-weight:600;}' +
      '.sp-tbl input.sp-sm{width:84px!important;min-width:84px;max-width:none!important;padding:6px 6px!important;text-align:center;-moz-appearance:textfield;}' +
      '.sp-tbl input.sp-sm::-webkit-outer-spin-button,.sp-tbl input.sp-sm::-webkit-inner-spin-button{-webkit-appearance:none;margin:0;}' +
      '.sp-tbl td.sp-num{min-width:92px;}' +
      '.sp-sm{width:70px;}.sp-bar2{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:8px 0;}' +
      '.sp-bar2 .form-input{margin:0;width:auto;padding:7px 9px;font-size:.82rem;}' +
      '.sp-cf{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px 12px;background:#fdf3e7;border-radius:10px;padding:10px;margin:6px 0;}' +
      '.sp-cf label{display:flex;flex-direction:column;font-size:.72rem;color:#555;gap:3px;}.sp-cf .form-input{margin:0;padding:6px 7px;font-size:.85rem;}' +
      '.sp-btn{padding:8px 12px;border-radius:9px;border:1px solid #2d6a4f;background:#2d6a4f;color:#fff;font-family:inherit;font-size:.8rem;font-weight:600;cursor:pointer;}' +
      '.sp-btn.ghost{background:#fff;color:#2d6a4f;}.sp-btn.hot{background:#b8661a;border-color:#b8661a;}.sp-x{border:0;background:none;color:#b3261e;font-size:1rem;cursor:pointer;}' +
      '.sp-muted{color:#888;font-size:.7rem;}' +
      '@media(max-width:600px){.sp-kpis{grid-template-columns:repeat(2,minmax(0,1fr));}.sp-kpi:nth-child(3){border-inline-start:0;padding-inline-start:0;}.sp-row{grid-template-columns:80px minmax(0,1fr);}.sp-bar{font-size:0;}}';
    document.head.appendChild(st);
  }
  function modal(inner) {
    var c = document.getElementById('modalContainer');
    var ov = c.querySelector('.modal-overlay'), md = c.querySelector('.modal');
    var keep = [ov ? ov.scrollTop : 0, md ? md.scrollTop : 0];
    c.innerHTML = '<div class="modal-overlay"><div class="modal" style="max-width:1240px;">' + inner + '</div></div>';
    ov = c.querySelector('.modal-overlay'); md = c.querySelector('.modal');
    if (ov) ov.scrollTop = keep[0]; if (md) md.scrollTop = keep[1];
  }
  function dIn(attrs, v, dis) { return '<input class="form-input" type="date" ' + attrs + ' value="' + esc(v || '') + '"' + (dis ? ' disabled' : '') + '>'; }
  function spanLabels(m) {
    return {
      field: [tt('שתילה', 'ปลูก', 'زراعة'), tt('תחילת קטיף', 'เริ่มเก็บเกี่ยว', 'بدء القطف')],
      vine:  [tt('לבלוב 15 ס״מ', 'ยอด 15 ซม.', 'براعم 15 سم'), tt('תחילת בציר', 'เริ่มเก็บองุ่น', 'بدء القطاف')],
      win:   [tt('פריחה', 'ออกดอก', 'إزهار'), tt('סוף קטיף', 'สิ้นสุดเก็บเกี่ยว', 'نهاية القطف')],
      dates: [tt('האבקה', 'ผสมเกสร', 'تلقيح'), tt('תחילת קטיף', 'เริ่มเก็บเกี่ยว', 'بدء القطف')]
    }[m];
  }
  function rk(i, k) { return 'data-sp-r="' + i + '" data-sp-k="' + k + '"'; }
  function winCell(r, i) {
    var m = types()[r.t].m, k = SPANK[m], lb = spanLabels(m), open = ui.open[r.id];
    return '<div class="sp-win">' + lb[0] + dIn(rk(i, k[0]), r[k[0]]) + lb[1] + dIn(rk(i, k[1]), r[k[1]]) +
      tt('אורך גידול (ימים)', 'ระยะปลูก (วัน)', 'مدة المحصول (أيام)') + '<input class="form-input" type="number" step="1" ' + rk(i, 'len') + ' value="' + cropLen(r) + '">' +
      '<span class="cw" id="spW' + i + '"></span>' +
      '<button class="sp-tog" data-sp-tog="' + i + '">' + (open ? '▾ ' : '▸ ') + tt('פסים', 'แถบ', 'أشرطة') + ' (' + (r.subs || []).length + ')</button></div>';
  }
  // Sampling key: how much ground one sample point speaks for, and its cost in time.
  function keyCell(r, i) {
    function f(k, lbl, step) { return '<label>' + lbl + '<input class="form-input" type="number" step="' + step + '" ' + rk(i, k) + ' value="' + (Number(r[k]) || 0) + '"></label>'; }
    return '<div class="sp-key">' + f('dpp', tt('ד׳ לנקודה', 'ดูนัม/จุด', 'دونم/نقطة'), 0.5) + f('min', tt('דק׳ לנקודה', 'นาที/จุด', 'دقائق/نقطة'), 1) +
      f('hot', tt('נק׳ מכוונות', 'จุดเฉพาะ', 'نقاط موجهة'), 1) + f('plants', tt('עצים/צמחים בנקודה', 'ต้น/จุด', 'أشجار/نقطة'), 1) +
      '<span class="kd" id="spK' + i + '"></span></div>';
  }
  function numIn(i, k, v, step) { return '<input class="form-input sp-sm" type="number" step="' + step + '" ' + rk(i, k) + ' value="' + v + '">'; }

  function ganttHtml() {
    var D = ui.data, M = months();
    var mOff = M.map(function (_, k) { return Math.round((Date.UTC(ui.y, 8 + k, 1) - S0()) / DAY); });
    var h = '<div class="sp-row"><div class="sp-muted">' + tt('לחצו על גידול לפסים', 'กดที่พืชเพื่อดูแถบ', 'اضغط على المحصول للأشرطة') + '</div><div class="sp-trk" style="height:18px;">' +
      mOff.map(function (o, k) { return '<span class="sp-mo" style="inset-inline-start:' + pct(o) + '%">' + M[k] + '</span>'; }).join('') + '</div></div>';
    D.rows.forEach(function (r, i) {
      if (!r.on) return;
      var open = ui.open[r.id], subs = r.subs || [];
      h += '<div class="sp-row cl"><div class="nm" data-sp-tog="' + i + '">' + (open ? '▾ ' : '▸ ') + '<span id="spN' + i + '">' + esc(rowName(r)) + '</span> <small>' + num(r.area, 0) + ' ' + tt('ד׳', 'ดูนัม', 'دونم') + ' · ' + subs.length + '</small></div><div class="sp-trk" data-sp-cur="1" id="spT' + i + '"></div></div>';
      if (!open) return;
      h += '<div class="sp-subs">' + subs.map(function (sb, j) {
        return '<div class="sp-row sub"><div class="nm" id="spSN' + i + '_' + j + '">' + esc(sb.name || '—') + '</div><div class="sp-trk" data-sp-cur="1" id="spT' + i + '_' + j + '"></div></div>';
      }).join('') + subs.map(function (sb, j) {
        var a = 'data-sp-sub="' + i + ':' + j + '"', x = subSpan(r, sb);
        return '<div class="sp-sed"><input class="form-input nmI" ' + a + ' data-sp-f="name" value="' + esc(sb.name) + '" placeholder="' + tt('שם הפס', 'ชื่อแถบ', 'اسم الشريط') + '">' +
          '<label><input type="checkbox" ' + a + ' data-sp-f="auto"' + (sb.auto ? ' checked' : '') + '>' + tt('צמוד לגידול', 'ตามช่วงปลูก', 'مرتبط بالمحصول') + '</label>' +
          tt('מ־', 'จาก', 'من') + dIn(a + ' data-sp-f="s"', sb.auto ? toIso(x[0]) : sb.s, sb.auto) + tt('עד', 'ถึง', 'إلى') + dIn(a + ' data-sp-f="e"', sb.auto ? toIso(x[1]) : sb.e, sb.auto) +
          '<label title="' + tt('נכלל בתמחור — הפקח מנטר בחלון הזה', 'คิดราคา', 'ضمن التسعير') + '"><input type="checkbox" ' + a + ' data-sp-f="pr"' + (sb.pr ? ' checked' : '') + '>₪ ' + tt('בתמחור', 'คิดราคา', 'بالتسعير') + '</label>' +
          '<button class="sp-x" data-no-sticky data-sp-sdel="' + i + ':' + j + '" title="' + tt('הסר פס', 'ลบแถบ', 'حذف الشريط') + '">✕</button></div>';
      }).join('') +
        '<div class="sp-sed"><button class="sp-btn ghost" data-sp-sadd="' + i + '">➕ ' + tt('הוסף פס', 'เพิ่มแถบ', 'إضافة شريط') + '</button>' +
        '<span class="sp-muted">' + tt('פס עם ₪ נספר בתמחור; פס בלי ₪ הוא הערה על הלוח בלבד.', 'แถบที่มี ₪ ถูกนับในราคา', 'الشريط مع ₪ يدخل في التسعير') + '</span></div></div>';
    });
    return h;
  }

  function customForm() {
    if (!ui.cf) return '';
    var c = ui.cf;
    var models = ['field', 'win', 'vine', 'dates'].map(function (m) { return '<option value="' + m + '"' + (c.m === m ? ' selected' : '') + '>' + modelName(m) + '</option>'; }).join('');
    var list = CUSTOM.map(function (x) {
      var used = ui.data.rows.some(function (r) { return r.t === x.k; });
      return '<span class="sp-muted" style="white-space:nowrap;">' + esc(x.name) + (used ? '' : ' <button class="sp-x" data-no-sticky data-sp-cdel="' + esc(x.k) + '" title="' + tt('מחק סוג גידול', 'ลบชนิดพืช', 'حذف نوع المحصول') + '">✕</button>') + '</span>';
    }).join(' · ');
    return '<div class="sp-cf">' +
      '<label>' + tt('שם הגידול', 'ชื่อพืช', 'اسم المحصول') + '<input class="form-input" data-sp-c="name" value="' + esc(c.name) + '"></label>' +
      '<label>' + tt('סוג עונה', 'แบบฤดู', 'نوع الموسم') + '<select class="form-input" data-sp-c="m">' + models + '</select></label>' +
      '<label>' + tt('אורך גידול (ימים)', 'ระยะปลูก (วัน)', 'مدة المحصول (أيام)') + '<input class="form-input" type="number" data-sp-c="cyc" value="' + c.cyc + '"></label>' +
      '<label>' + tt('דונם לנקודת דגימה', 'ดูนัม/จุด', 'دونم/نقطة') + '<input class="form-input" type="number" step="0.5" data-sp-c="dpp" value="' + c.dpp + '"></label>' +
      '<label>' + tt('דקות לנקודה', 'นาที/จุด', 'دقائق/نقطة') + '<input class="form-input" type="number" data-sp-c="min" value="' + c.min + '"></label>' +
      '<label>' + tt('נקודות מכוונות לביקור', 'จุดเฉพาะ/ครั้ง', 'نقاط موجهة/زيارة') + '<input class="form-input" type="number" data-sp-c="hot" value="' + c.hot + '"></label>' +
      '<label>' + tt('עצים/צמחים בנקודה', 'ต้น/จุด', 'أشجار/نقطة') + '<input class="form-input" type="number" data-sp-c="plants" value="' + c.plants + '"></label>' +
      '<label style="grid-column:span 2;">' + tt('מזיקי מטרה', 'ศัตรูพืชเป้าหมาย', 'الآفات المستهدفة') + '<input class="form-input" data-sp-c="pests" value="' + esc(c.pests) + '"></label>' +
      '<div class="sp-bar2" style="grid-column:1/-1;margin:0;"><button class="sp-btn" id="spCfOk">✓ ' + tt('צור והוסף לתוכנית', 'สร้างและเพิ่ม', 'إنشاء وإضافة') + '</button>' +
        '<button class="sp-btn ghost" id="spCfNo">' + tt('ביטול', 'ยกเลิก', 'إلغاء') + '</button>' + (list ? '<span class="sp-muted">' + tt('גידולים שהוספתם:', 'พืชที่เพิ่ม:', 'محاصيل مضافة:') + '</span> ' + list : '') + '</div></div>';
  }

  function paint() {
    var D = ui.data, P = D.params, T = types();
    var dun = P.mode === 'dunam';
    function sel(k, opts) { return '<select class="form-input" data-sp-p="' + k + '">' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (P[k] === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>'; }
    var par0 = '<label>' + tt('שיטת תמחור', 'วิธีคิดราคา', 'طريقة التسعير') + sel('mode', [['hour', tt('לפי עלות שעה', 'ตามค่าแรงต่อชม.', 'حسب تكلفة الساعة')], ['dunam', tt('לפי ₪ לדונם', 'ตาม ₪ ต่อดูนัม', 'حسب ₪ للدونم')]]) + '</label>' +
      '<label>' + tt('הוצאות רכב לשנה, לרכב (₪)', 'ค่ารถต่อปีต่อคัน (₪)', 'مصاريف المركبة سنوياً (₪)') + '<input class="form-input" type="number" step="1000" data-sp-p="veh" value="' + P.veh + '"></label>' +
      '<label>' + tt('מספר רכבים', 'จำนวนรถ', 'عدد المركبات') + '<input class="form-input" type="number" step="1" data-sp-p="cars" value="' + P.cars + '"></label>';
    var par = [
      ['rate', tt('עלות שעת פקח (₪, כולל רכב)', 'ค่าแรงต่อชม. (₪ รวมรถ)', 'تكلفة ساعة المراقب (₪ مع المركبة)'), 5],
      ['fix', tt('שעות קבועות לביקור (נסיעה, דוח)', 'ชม.คงที่ต่อครั้ง (เดินทาง รายงาน)', 'ساعات ثابتة لكل زيارة'), 0.25],
      ['mg', tt('רווח (%)', 'กำไร (%)', 'الربح (%)'), 1],
      ['hpd', tt('שעות עבודה ביום', 'ชม.ทำงานต่อวัน', 'ساعات العمل يومياً'), 0.5],
      ['dps', tt('ימי עבודה בשבוע לפקח', 'วันทำงานต่อสัปดาห์', 'أيام العمل أسبوعياً'), 0.5],
      ['pre', tt('גד״ש: ניטור מתחיל אחרי שתילה (ימים)', 'พืชไร่: เริ่มหลังปลูก (วัน)', 'حقلي: البدء بعد الزراعة (أيام)'), 1],
      ['post', tt('ניטור אחרי תחילת קטיף/בציר (ימים)', 'ติดตามหลังเริ่มเก็บ (วัน)', 'المراقبة بعد بدء القطف (أيام)'), 1],
      ['ovl', tt('מקדם זמן כשכמה פסים בתמחור חופפים', 'ตัวคูณเมื่อแถบคิดราคาซ้อนกัน', 'معامل عند تداخل الأشرطة المسعّرة'), 0.05]
    ].map(function (p) {
      var off = dun && (p[0] === 'rate' || p[0] === 'mg');
      return '<label' + (off ? ' style="opacity:.45" title="' + tt('לא בשימוש בתמחור לפי דונם', 'ไม่ใช้ในการคิดตามดูนัม', 'غير مستخدم في التسعير حسب الدونم') + '"' : '') + '>' + p[1] + '<input class="form-input" type="number" step="' + p[2] + '" data-sp-p="' + p[0] + '" value="' + P[p[0]] + '"' + (off ? ' disabled' : '') + '></label>';
    }).join('');
    par = par0 + par;

    var rows = D.rows.map(function (r, i) {
      var t = T[r.t];
      return '<tr id="spR' + i + '"' + (r.on ? '' : ' class="off"') + '>' +
        '<td><input type="checkbox" ' + rk(i, 'on') + (r.on ? ' checked' : '') + '></td>' +
        '<td><div class="sp-crop" style="border-color:' + COL[t.g] + '">' + esc(t.name) + '<small>' + esc(t.pests) + '</small></div>' +
          '<input class="form-input" style="margin-top:3px;width:130px;" placeholder="' + tt('משק / חלקה', 'ฟาร์ม / แปลง', 'مزرعة / قطعة') + '" ' + rk(i, 'label') + ' value="' + esc(r.label) + '"></td>' +
        '<td class="sp-num">' + numIn(i, 'area', r.area, 1) + '</td><td>' + winCell(r, i) + '</td>' +
        '<td class="sp-num">' + numIn(i, 'vpw', r.vpw, 0.5) + '</td><td>' + keyCell(r, i) + '</td>' +
        ['h', 'w', 's'].map(function (k) { return '<td class="n" id="spO' + i + k + '"></td>'; }).join('') +
        (dun ? '<td class="sp-num">' + numIn(i, 'rate', Number(r.rate) || 0, 0.5) + '<select class="form-input sp-bill" ' + rk(i, 'bill') + '>' + BILLS.map(function (b) { return '<option value="' + b + '"' + (billOf(r) === b ? ' selected' : '') + '>' + billName(b) + '</option>'; }).join('') + '</select><div class="sp-muted" id="spO' + i + 'm"></div></td>' : '<td class="n" id="spO' + i + 'r"></td>') +
        ['q', 'v', 'd', 'p'].map(function (k) { return '<td class="n" id="spO' + i + k + '"></td>'; }).join('') +
        '<td><button class="sp-x" data-no-sticky data-sp-del="' + i + '" title="' + tt('הסר', 'ลบ', 'حذف') + '">✕</button></td></tr>';
    }).join('');

    var opts = Object.keys(T).map(function (k) { return '<option value="' + esc(k) + '"' + (ui.addT === k ? ' selected' : '') + '>' + esc(T[k].name) + '</option>'; }).join('') +
      '<option value="__new"' + (ui.addT === '__new' ? ' selected' : '') + '>✚ ' + tt('גידול חדש…', 'พืชใหม่…', 'محصول جديد…') + '</option>';
    var head = [tt('כלול', 'รวม', 'تضمين'), tt('גידול ומזיקי מטרה', 'พืชและศัตรูพืช', 'المحصول والآفات'), tt('שטח (ד׳)', 'พื้นที่ (ดูนัม)', 'المساحة (دونم)'), tt('תקופת גידול ופסי ניטור', 'ช่วงปลูกและแถบติดตาม', 'فترة المحصول وأشرطة الرصد'),
      tt('ביקורים בשבוע', 'ครั้ง/สัปดาห์', 'زيارات أسبوعياً'), tt('מפתח דגימה', 'แผนสุ่มตัวอย่าง', 'مفتاح أخذ العينات'), tt('שעות לביקור', 'ชม./ครั้ง', 'ساعات/زيارة'), tt('שבועות', 'สัปดาห์', 'أسابيع'),
      tt('שעות בעונה', 'ชม.ทั้งฤดู', 'ساعات الموسم'),
      (dun ? tt('₪ לדונם ✎ וחיוב לפי', '₪/ดูนัม ✎ คิดตาม', '₪/دونم ✎ والفوترة') : tt('₪ לדונם לחודש', '₪/ดูนัม/เดือน', '₪/دونم/شهر')),
      tt('₪ לשעה', '₪/ชม.', '₪/ساعة') + (dun ? ' (' + tt('נגזר', 'คำนวณ', 'مشتق') + ')' : ''),
      tt('₪ לדונם לביקור', '₪/ดูนัม/ครั้ง', '₪/دونم/زيارة'), tt('₪ לדונם לעונה', '₪/ดูนัม/ฤดู', '₪/دونم/موسم'), tt('מחיר סגור', 'ราคาเหมา', 'سعر مغلق'), ''];

    modal('<h2>🧮 ' + tt('תכנון ותמחור פיקוח מזיקים', 'วางแผนและคิดราคาการติดตามศัตรูพืช', 'تخطيط وتسعير رصد الآفات') + '</h2>' +
      '<div class="sp-bar2"><button class="sp-btn ghost" id="spPrev" data-no-sticky title="' + tt('עונה קודמת', 'ฤดูก่อน', 'الموسم السابق') + '">→</button><b>' + tt('עונה', 'ฤดู', 'موسم') + ' ' + ui.y + '/' + String(ui.y + 1).slice(2) + '</b><button class="sp-btn ghost" id="spNext" data-no-sticky title="' + tt('עונה הבאה', 'ฤดูถัดไป', 'الموسم التالي') + '">←</button>' +
        '<button class="sp-btn ghost" id="spSat" data-no-sticky>🛰️ ' + tt('דונם פעיל מלוויין', 'พื้นที่จริงจากดาวเทียม', 'دونم نشط من القمر') + '</button>' +
        (ui.saved ? '' : '<span class="sp-muted">' + tt('תוכנית דוגמה — עדיין לא נשמרה לעונה זו', 'แผนตัวอย่าง ยังไม่บันทึก', 'خطة نموذجية — لم تُحفظ بعد') + '</span>') + '</div>' +
      (ui.sat ? satHtml() : '') +
      '<div class="sp-kpis"><div class="sp-kpi"><b id="spKt"></b><span>' + tt('מחיר סגור לעונה, כל הגידולים', 'ราคาเหมาทั้งฤดู', 'السعر المغلق للموسم') + '</span></div>' +
        '<div class="sp-kpi"><b id="spKh"></b><span id="spKhL"></span></div><div class="sp-kpi"><b id="spKp"></b><span id="spKpL"></span></div>' +
        '<div class="sp-kpi"><b id="spKs"></b><span>' + tt('פקחים נדרשים בשיא', 'จำนวนผู้ตรวจที่ต้องการ', 'المراقبون المطلوبون في الذروة') + '</span></div></div>' +
      '<div class="sp-econ" id="spEcon"></div>' +
      '<div class="sp-h">' + tt('תמחור לפי ענף', 'ราคาตามสาขา', 'التسعير حسب الفرع') + '</div><div class="sp-wrap"><table class="sp-tbl sp-br" id="spBr"></table></div>' +
      '<p class="sp-ins" id="spIns"></p>' +
      '<div class="sp-h">' + tt('לוח העונה', 'ตารางฤดู', 'جدول الموسم') + '</div><div id="spGantt">' + ganttHtml() + '</div>' +
      '<div class="sp-row" style="border:0;margin-top:8px;"><div class="nm sp-muted">' + tt('דונם בניטור', 'ดูนัมที่ติดตาม', 'دونم قيد الرصد') + '</div><div class="sp-cols dun" data-sp-cur="1" id="spDun"></div></div>' +
      '<div class="sp-row" style="border:0;margin-top:14px;"><div class="nm sp-muted">' + tt('שעות בשבוע', 'ชม./สัปดาห์', 'ساعات أسبوعياً') + '</div><div class="sp-cols" data-sp-cur="1" id="spCols"></div></div>' +
      '<div class="sp-curbox" id="spCurBox"></div><div class="sp-leg" id="spLeg"></div>' +
      '<div class="sp-h">' + tt('הנחות תמחור', 'สมมติฐานราคา', 'افتراضات التسعير') + '</div><div class="sp-par">' + par + '</div>' +
      '<div class="sp-wrap"><table class="sp-tbl"><thead><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + rows + '</tbody>' +
        '<tfoot><tr><td></td><td>' + tt('סה״כ', 'รวม', 'المجموع') + '</td><td class="n" id="spFa"></td><td></td><td></td><td></td><td></td><td></td><td class="n" id="spFh"></td><td></td><td class="n" id="spFq"></td><td></td><td class="n" id="spFd"></td><td class="n" id="spFp"></td><td></td></tr></tfoot></table></div>' +
      '<div class="sp-bar2"><select class="form-input" id="spAddT">' + opts + '</select><button class="sp-btn ghost" id="spAdd">➕ ' + tt('הוסף גידול', 'เพิ่มพืช', 'إضافة محصول') + '</button></div>' + customForm() +
      '<p class="sp-muted">' + tt('מפתח דגימה: נקודה אחת (למשל 2 עצים) מייצגת את הדונמים סביבה. נקודות לביקור = שטח ÷ דונם לנקודה (מעוגל למעלה) + נקודות מכוונות באזורים מועדים. שעות לביקור = שעות קבועות + נקודות × דקות לנקודה ÷ 60. ₪ לדונם לביקור = שעות לביקור × עלות שעה × (1 + רווח) ÷ שטח. מחיר סגור = שעות בעונה × עלות שעה × (1 + רווח). אורך הגידול נקבע בתאריכים או במספר ימים; שינוי תאריך ההתחלה מזיז את כל הגידול. פס "צמוד לגידול": גד״ש מ־14 יום אחרי שתילה עד שבוע אחרי תחילת קטיף, כרם עד שבוע אחרי תחילת בציר, מטע לכל תקופת הגידול. כשכמה פסים בתמחור פעילים באותו שבוע הביקור משותף וארוך יותר לפי המקדם.', 'ชม./ครั้ง = ชม.คงที่ + พื้นที่ ÷ ดูนัม/ชม. ราคาเหมา = ชม.ทั้งฤดู × ค่าแรง × (1 + กำไร)', 'ساعات الزيارة = ساعات ثابتة + المساحة ÷ دونم/ساعة. السعر المغلق = ساعات الموسم × تكلفة الساعة × (1 + الربح)') + '</p>' +
      '<div class="modal-buttons">' +
        '<button class="btn btn-primary sp-btn' + (ui.dirty ? ' hot' : '') + '" id="spSave">💾 ' + tt('שמור', 'บันทึก', 'حفظ') + '</button>' +
        '<button class="btn btn-secondary" id="spPrint">🖨️ ' + tt('הדפס / PDF', 'พิมพ์', 'طباعة') + '</button>' +
        '<button class="btn btn-secondary" id="spCopy">📋 ' + tt('העתק סיכום', 'คัดลอกสรุป', 'نسخ الملخص') + '</button>' +
        '<button class="btn btn-secondary" id="spReset">↺ ' + tt('תוכנית דוגמה', 'แผนตัวอย่าง', 'خطة نموذجية') + '</button>' +
        '<button class="btn btn-secondary" id="spClose" data-a="close">' + tt('סגור', 'ปิด', 'إغلاق') + '</button></div>');
    bind();
    update();
  }

  function markDirty() { ui.dirty = true; var b = document.getElementById('spSave'); if (b) b.classList.add('hot'); }
  function ij(v) { var p = String(v).split(':'); return [Number(p[0]), Number(p[1])]; }

  function bind() {
    var box = document.querySelector('#modalContainer .modal');
    function onEdit(e) {
      var el = e.target;
      // custom crop form — not part of the plan until created
      var cf = el.getAttribute('data-sp-c');
      if (cf) { ui.cf[cf] = el.type === 'number' ? (Number(el.value) || 0) : el.value; return; }
      var p = el.getAttribute('data-sp-p');
      if (p && el.tagName === 'SELECT') {
        var P0 = ui.data.params, before = ui.data.rows.map(calc);
        if (p === 'mode' && el.value === 'dunam') {
          // start each row from what the hourly pricing charged, so switching keeps the price
          ui.data.rows.forEach(function (r, j) { if (r.rate == null) r.rate = Math.round(before[j].rateEff * 2) / 2; });
        }
        if (p === 'per' && el.value !== P0.per) {
          ui.data.rows.forEach(function (r, j) {
            if (r.rate == null) return;
            var m = before[j].months || 1;
            r.rate = Math.round((el.value === 'season' ? r.rate * m : r.rate / m) * 2) / 2;
          });
        }
        P0[p] = el.value; markDirty(); paint(); return;
      }
      if (p) { ui.data.params[p] = Number(el.value) || 0; markDirty(); refreshAutoDates(); update(); return; }
      var sub = el.getAttribute('data-sp-sub');
      if (sub) {
        var q = ij(sub), r0 = ui.data.rows[q[0]], sb = r0.subs[q[1]], f = el.getAttribute('data-sp-f');
        if (f === 'auto') {
          // Leaving auto keeps the window where it was, as editable dates.
          if (!el.checked) { var x = autoSpan(r0); sb.s = toIso(x[0]); sb.e = toIso(x[1]); }
          sb.auto = el.checked; markDirty(); paint(); return;
        }
        if (f === 'pr') sb.pr = el.checked;
        else sb[f] = el.value;
        if (f === 'name') { var n = document.getElementById('spSN' + sub.replace(':', '_')); if (n) n.textContent = el.value || '—'; }
        markDirty(); update(); return;
      }
      var i = el.getAttribute('data-sp-r'), k = el.getAttribute('data-sp-k');
      if (i == null || !k) return;
      var r = ui.data.rows[Number(i)], sk = spanKeys(r);
      function setIn(key, v) { var x = box.querySelector('[data-sp-r="' + i + '"][data-sp-k="' + key + '"]'); if (x && x !== el) x.value = v; }
      if (k === 'on') { r.on = el.checked; markDirty(); paint(); return; }
      if (k === 'len') {
        // Length drives the harvest date; the start stays put.
        r[sk[1]] = addDays(r[sk[0]], Number(el.value) || 0); setIn(sk[1], r[sk[1]]);
      } else if (k === sk[0]) {
        // A new start date shifts the whole crop: same length, later harvest.
        var keep = cropLen(r); r[k] = el.value; r[sk[1]] = addDays(r[k], keep); setIn(sk[1], r[sk[1]]);
      } else {
        r[k] = el.type === 'number' ? (Number(el.value) || 0) : el.value;
        if (k === sk[1]) setIn('len', cropLen(r));
      }
      if (k === 'label') { var nm = document.getElementById('spN' + i); if (nm) nm.textContent = rowName(r); }
      markDirty(); refreshAutoDates(); update();
    }
    box.addEventListener('input', function (e) { if (!e.target.getAttribute('data-sp-g')) onEdit(e); });
    box.addEventListener('change', function (e) {
      var gk = e.target.getAttribute && e.target.getAttribute('data-sp-g'); if (!gk) return;
      var g = gk.split(':')[0], k = gk.split(':')[1], v = e.target.value; if (v === '') return;
      ui.data.rows.forEach(function (r) { if (types()[r.t].g === g) r[k] = k === 'bill' ? v : (Number(v) || 0); });
      // repaint after the event: change fires inside blur, and replacing the field mid-blur throws
      markDirty(); setTimeout(paint, 0);
    });
    box.addEventListener('change', function (e) { if (e.target.tagName === 'SELECT' && e.target.getAttribute('data-sp-c')) onEdit(e); });
    box.addEventListener('click', function (e) {
      var t = e.target;
      if (t.closest && t.closest('input,select,label')) return;
      var del = t.getAttribute && t.getAttribute('data-sp-del');
      if (del != null) { ui.data.rows.splice(Number(del), 1); markDirty(); paint(); return; }
      var sd = t.getAttribute && t.getAttribute('data-sp-sdel');
      if (sd) { var q = ij(sd); ui.data.rows[q[0]].subs.splice(q[1], 1); markDirty(); paint(); return; }
      var sa = t.getAttribute && t.getAttribute('data-sp-sadd');
      if (sa != null) {
        var r = ui.data.rows[Number(sa)], sk = spanKeys(r);
        r.subs.push({ id: uid(), name: tt('פס חדש', 'แถบใหม่', 'شريط جديد'), auto: false, pr: false, s: r[sk[0]], e: r[sk[1]] });
        markDirty(); paint(); return;
      }
      var cd = t.getAttribute && t.getAttribute('data-sp-cdel');
      if (cd) { CUSTOM = CUSTOM.filter(function (c) { return c.k !== cd; }); ui.data.custom = CUSTOM; if (ui.addT === cd) ui.addT = 'potato'; markDirty(); paint(); return; }
      var cz = t.closest && t.closest('[data-sp-cur]');
      if (cz) {
        // RTL: day 0 sits at the right edge of every track.
        var rc = cz.getBoundingClientRect(), fr = (rc.right - e.clientX) / rc.width;
        ui.cw = Math.min(NW - 1, Math.max(0, Math.floor(fr * SPAN / 7))); update(); return;
      }
      if (t.getAttribute && t.getAttribute('data-sp-curx') != null) { ui.cw = null; update(); return; }
      var tg = t.closest && t.closest('[data-sp-tog]');
      if (tg) { var rr = ui.data.rows[Number(tg.getAttribute('data-sp-tog'))]; ui.open[rr.id] = !ui.open[rr.id]; paint(); }
    });
    function season(d) {
      if (ui.dirty) save();
      ui.y += d; load().then(paint);
    }
    document.getElementById('spPrev').addEventListener('click', function () { season(-1); });
    document.getElementById('spSat').addEventListener('click', function () { if (ui.sat) ui.sat = null; else satInit(); paint(); });
    if (ui.sat) {
      var sr = document.getElementById('spSatRun'); if (sr) sr.addEventListener('click', satRun);
      var sa = document.getElementById('spSatApply'); if (sa) sa.addEventListener('click', satApply);
      var sv = document.getElementById('spSatReview'); if (sv) sv.addEventListener('click', function () { ui.sat.prev = satPlan(); paint(); });
      var sc = document.getElementById('spSatCancel'); if (sc) sc.addEventListener('click', function () { ui.sat.prev = null; paint(); });
      box.querySelectorAll('[data-sat-pa]').forEach(function (el) { el.addEventListener('change', function () { ui.sat.prev[+el.getAttribute('data-sat-pa')].useA = el.checked; }); });
      box.querySelectorAll('[data-sat-pd]').forEach(function (el) { el.addEventListener('change', function () { ui.sat.prev[+el.getAttribute('data-sat-pd')].useD = el.checked; }); });
      box.querySelectorAll('[data-sat-farm]').forEach(function (el) { el.addEventListener('change', function () { ui.sat.on[el.getAttribute('data-sat-farm')] = el.checked; }); });
      box.querySelectorAll('[data-sat]').forEach(function (el) { el.addEventListener('change', function () {
        var k = el.getAttribute('data-sat');
        ui.sat[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (Number(el.value) || 0) : el.value;
        if ((k === 'peak' || k === 'rise') && ui.sat.res) { ui.sat.res = null; ui.sat.prev = null; toast(tt('הסף השתנה — לחצו בדוק שוב', 'เปลี่ยนเกณฑ์ — ตรวจอีกครั้ง', 'تغيّر الحد — افحص مجدداً')); paint(); }
      }); });
      box.querySelectorAll('[data-sat-target]').forEach(function (el) { el.addEventListener('change', function () { ui.sat.target[el.getAttribute('data-sat-target')] = el.value; if (ui.sat.prev) { ui.sat.prev = null; paint(); } }); });
      box.querySelectorAll('[data-sat-crop]').forEach(function (el) { el.addEventListener('click', function () { var k = el.getAttribute('data-sat-crop'); ui.sat.openCrop[k] = !ui.sat.openCrop[k]; paint(); }); });
    }
    document.getElementById('spNext').addEventListener('click', function () { season(1); });
    document.getElementById('spAddT').addEventListener('change', function () {
      ui.addT = this.value;
      if (ui.addT === '__new' && !ui.cf) { ui.cf = { name: '', m: 'field', cyc: 120, dpp: 5, min: 12, hot: 2, plants: 2, pests: '' }; paint(); }
    });
    document.getElementById('spAdd').addEventListener('click', function () {
      if (ui.addT === '__new') { if (!ui.cf) { ui.cf = { name: '', m: 'field', cyc: 120, dpp: 5, min: 12, hot: 2, plants: 2, pests: '' }; paint(); } return; }
      var r = newRow(ui.addT); ui.data.rows.push(r); ui.open[r.id] = true; markDirty(); paint();
    });
    var ok = document.getElementById('spCfOk');
    if (ok) ok.addEventListener('click', function () {
      var c = ui.cf, name = String(c.name || '').trim();
      if (!name) { toast('⚠️ ' + tt('תנו שם לגידול', 'ใส่ชื่อพืช', 'أدخل اسم المحصول')); return; }
      var k = 'c' + uid();
      CUSTOM.push({ k: k, name: name, m: c.m, cyc: Number(c.cyc) || 100, dpp: Number(c.dpp) || 5, min: Number(c.min) || 12, hot: Number(c.hot) || 0, plants: Number(c.plants) || 2, pests: String(c.pests || '').trim() });
      ui.data.custom = CUSTOM;
      var r = newRow(k); ui.data.rows.push(r); ui.open[r.id] = true;
      ui.addT = k; ui.cf = null; markDirty(); paint();
    });
    var no = document.getElementById('spCfNo');
    if (no) no.addEventListener('click', function () { ui.cf = null; ui.addT = 'potato'; paint(); });
    document.getElementById('spSave').addEventListener('click', save);
    document.getElementById('spReset').addEventListener('click', function () { ui.data = defaults(); markDirty(); paint(); });
    document.getElementById('spClose').addEventListener('click', function () {
      // the window always closes, even if the save is refused
      try { if (ui.dirty) save(); } catch (e) { console.error('ScoutPlan save on close failed', e); }
      document.getElementById('modalContainer').innerHTML = '';
    });
    document.getElementById('spPrint').addEventListener('click', printReport);
    document.getElementById('spCopy').addEventListener('click', function () {
      var txt = summaryText();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () { toast('📋 ' + tt('הסיכום הועתק', 'คัดลอกแล้ว', 'تم النسخ')); },
          function () { toast('⚠️ ' + tt('ההעתקה נחסמה', 'คัดลอกไม่ได้', 'تعذر النسخ')); });
      }
    });
  }
  // Auto sub-bars show their (disabled) dates; keep them in step with the crop.
  function refreshAutoDates() {
    ui.data.rows.forEach(function (r, i) {
      (r.subs || []).forEach(function (sb, j) {
        if (!sb.auto) return;
        var x = autoSpan(r), a = '[data-sp-sub="' + i + ':' + j + '"]';
        var s = document.querySelector(a + '[data-sp-f="s"]'), e = document.querySelector(a + '[data-sp-f="e"]');
        if (s) s.value = toIso(x[0]); if (e) e.value = toIso(x[1]);
      });
    });
  }

  // ── active dunams from the satellite ──
  function satFarms() {
    var S = window.SprayStore || {}, M = window.MapAccess;
    var list = M && M.listPlotsWithRings ? M.listPlotsWithRings() : [];
    var by = {};
    list.forEach(function (p) {
      if (!p.farmId || !p.rings || !p.rings.length || TREE_CROPS.indexOf(p.crop) >= 0) return;
      (by[p.farmId] = by[p.farmId] || []).push(p);
    });
    var names = {}; (S.getFarms ? S.getFarms() : []).forEach(function (f) { names[f.id] = f.name; });
    return Object.keys(by).map(function (id) { return { id: id, name: names[id] || ('#' + id), plots: by[id] }; })
      .sort(function (a, b) { return b.plots.length - a.plots.length; });
  }
  function satInit() {
    var on = {};
    // farms whose field plots carry a crop name; plots with none are often orchards not yet named
    satFarms().forEach(function (f) { on[f.id] = f.plots.some(function (p) { return !!p.crop; }); });
    ui.sat = { from: iso(ui.y - 1, 9, 1), to: iso(ui.y, 8, 31), on: on, peak: 0.4, rise: 0.2, res: null, busy: false, prev: null, target: {}, openCrop: {} };
  }
  function todayIso() { return new Date().toISOString().slice(0, 10); }
  function satDoc(d) {
    d = d && typeof d === 'object' ? d : {};
    return { plots: d.plots && typeof d.plots === 'object' ? d.plots : {}, fetched: d.fetched && typeof d.fetched === 'object' ? d.fetched : {}, updated: d.updated || 0, by: d.by || '' };
  }
  // Loads each chosen farm's cached series, fetches what the period lacks,
  // merges it into the cache as the satellite screen does, then classifies.
  function satRun() {
    var st = ui.sat; if (!st || st.busy || typeof DB === 'undefined') return;
    var fs = satFarms().filter(function (f) { return st.on[f.id]; });
    if (!fs.length) { toast('⚠️ ' + tt('בחרו לפחות משק אחד', 'เลือกอย่างน้อยหนึ่งฟาร์ม', 'اختر مزرعة واحدة على الأقل')); return; }
    if (!(st.from < st.to)) { toast('⚠️ ' + tt('תאריך ההתחלה צריך להיות לפני הסוף', 'วันเริ่มต้องก่อนวันสิ้นสุด', 'يجب أن يسبق البدء النهاية')); return; }
    st.busy = true; st.prog = ''; st.res = null; st.prev = null; paint();
    var today = todayIso(), end = st.to < today ? st.to : today, docs = {}, errs = 0, quota = 0;
    var canPull = typeof Satellite !== 'undefined' && Satellite.pull && typeof firebase !== 'undefined' && firebase.app && firebase.app().functions;
    var chain = Promise.resolve();
    fs.forEach(function (f) {
      chain = chain.then(function () { return DB.loadAsync(SAT_PREFIX + f.id); }).then(function (d) {
        var D = satDoc(d); docs[f.id] = D;
        var need = f.plots.filter(function (p) {
          var pts = D.plots[p.id] || [];
          if (!pts.length) return true;
          return pts[0].d > addDays(st.from, 20) || pts[pts.length - 1].d < addDays(end, -20);
        });
        if (!need.length || !canPull) return;
        // batched, saved as it goes, and waits out Copernicus' per-minute limit (satellite.js)
        return Satellite.pull(f.id, [{ from: st.from, plots: need }], function (t) {
          st.prog = f.name + ' ' + t; var b = document.getElementById('spSatRun'); if (b) b.textContent = '⏳ ' + st.prog;
        }).then(function (r) { docs[f.id] = satDoc(r.doc); errs += r.errs; quota += r.quota; }, function () { errs += need.length; });
      });
    });
    chain.then(function () {
      st.busy = false; st.prog = ''; st.res = satClassify(fs, docs);
      if (quota) toast('⚠️ ' + quota + ' ' + tt('חלקות לא נמשכו — Copernicus עדיין מגביל קריאות. מה שנמשך נשמר; לחצו בדוק שוב בעוד כמה דקות.', 'แปลงยังไม่ดึง ลองอีกครั้งภายหลัง', 'قطع لم تُجلب — حاول لاحقاً'));
      else if (errs) toast('⚠️ ' + errs + ' ' + tt('חלקות לא נמשכו מהלוויין', 'แปลงดึงไม่ได้', 'قطع لم تُجلب'));
      paint();
    }, function (e) { st.busy = false; st.prog = ''; toast('❌ ' + String((e && e.message) || e)); paint(); });
  }
  function satClassify(fs, docs) {
    var st = ui.sat, out = [];
    fs.forEach(function (f) {
      var D = docs[f.id] || satDoc(null);
      f.plots.forEach(function (p) {
        var pts = (D.plots[p.id] || []).filter(function (q) { return q.d >= st.from && q.d <= st.to && (q.c == null || q.c >= 0.8) && isFinite(q.v); });
        var row = { farm: f.name, id: p.id, name: p.name || String(p.id), crop: p.crop || '?', area: p.declared || p.measured || 0, n: pts.length };
        if (pts.length < 6) { row.state = 'nodata'; out.push(row); return; }
        // median of three smooths single noisy passes
        var v = pts.map(function (q, i) { var a = [pts[Math.max(0, i - 1)].v, q.v, pts[Math.min(pts.length - 1, i + 1)].v].sort(function (x, y) { return x - y; }); return a[1]; });
        var lo = Math.min.apply(null, v), hi = Math.max.apply(null, v), ih = v.indexOf(hi);
        row.lo = lo; row.hi = hi; row.peakD = pts[ih].d;
        row.state = (hi >= st.peak && hi - lo >= st.rise) ? 'active' : 'idle';
        if (row.state === 'active') {
          var half = lo + (hi - lo) / 2, i0 = ih, i1 = ih;
          while (i0 > 0 && v[i0 - 1] >= half) i0--;
          while (i1 < v.length - 1 && v[i1 + 1] >= half) i1++;
          row.g0 = pts[i0].d; row.g1 = pts[i1].d;
          // separate green spells of three passes or more = cycles
          var cyc = 0, run = 0;
          v.forEach(function (x) { if (x >= half) { run++; if (run === 3) cyc++; } else run = 0; });
          row.cycles = cyc;
        }
        out.push(row);
      });
    });
    return out;
  }
  function satGroups() {
    var g = {};
    (ui.sat.res || []).forEach(function (r) {
      var k = r.crop || '?';
      var o = g[k] = g[k] || { crop: k, plots: [], reg: 0, act: 0, nod: 0, g0: [], g1: [] };
      o.plots.push(r); o.reg += r.area;
      if (r.state === 'active') { o.act += r.area; o.g0.push(r.g0); o.g1.push(r.g1); }
      if (r.state === 'nodata') o.nod += r.area;
    });
    return Object.keys(g).map(function (k) {
      var o = g[k]; o.g0.sort(); o.g1.sort();
      o.m0 = o.g0.length ? o.g0[Math.floor(o.g0.length / 2)] : null;
      o.m1 = o.g1.length ? o.g1[Math.floor(o.g1.length / 2)] : null;
      if (!(k in ui.sat.target)) ui.sat.target[k] = APP_TO_TYPE[k] || '';
      return o;
    }).sort(function (a, b) { return b.act - a.act; });
  }
  function fmtDate(d) { var m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? m[3] + '/' + m[2] + '/' + m[1].slice(2) : '—'; }
  function satHtml() {
    var st = ui.sat; if (!st) return '';
    var fs = satFarms(), T = types();
    var h = '<div class="sp-sat"><div class="sp-h" style="margin-top:0">🛰️ ' + tt('דונם פעיל מהלוויין (NDVI)', 'พื้นที่ที่ปลูกจริงจากดาวเทียม', 'الدونمات النشطة من القمر الصناعي') + '</div>' +
      '<div class="sp-muted">' + tt('לכל חלקת גד״ש במשקים שנבחרו נבדקת סדרת ה-NDVI של Sentinel-2 בתקופה. חלקה נחשבת מעובדת אם ה-NDVI שלה הגיע לסף ועלה מעל השפל שלה. בסוף אתם מחליטים אם להשתמש במספרים.', 'ตรวจ NDVI ของแต่ละแปลงในช่วงเวลา', 'فحص NDVI لكل قطعة خلال الفترة') + '</div>' +
      '<div class="sp-satf">' + fs.map(function (f) {
        return '<label><input type="checkbox" data-sat-farm="' + esc(f.id) + '"' + (st.on[f.id] ? ' checked' : '') + '>' + esc(f.name) + ' <span class="sp-muted">(' + f.plots.length + ')</span></label>';
      }).join('') + (fs.length ? '' : '<span class="sp-muted">' + tt('אין חלקות גד״ש עם גבולות במפה', 'ไม่มีแปลงพืชไร่ที่มีขอบเขต', 'لا قطع حقلية بحدود') + '</span>') + '</div>' +
      '<div class="sp-satp"><label>' + tt('מ־', 'จาก', 'من') + '<input class="form-input" type="date" data-sat="from" value="' + esc(st.from) + '"></label>' +
        '<label>' + tt('עד', 'ถึง', 'إلى') + '<input class="form-input" type="date" data-sat="to" value="' + esc(st.to) + '"></label>' +
        '<label>' + tt('סף שיא NDVI', 'NDVI สูงสุดขั้นต่ำ', 'حد ذروة NDVI') + '<input class="form-input" type="number" step="0.05" data-sat="peak" value="' + st.peak + '"></label>' +
        '<label>' + tt('עלייה מעל השפל', 'เพิ่มขึ้นจากต่ำสุด', 'ارتفاع فوق الأدنى') + '<input class="form-input" type="number" step="0.05" data-sat="rise" value="' + st.rise + '"></label>' +
        '<button class="sp-btn" id="spSatRun" data-no-sticky' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? '⏳ ' + (st.prog || tt('בודק…', 'กำลังตรวจ…', 'جارٍ الفحص…')) : '🛰️ ' + tt('בדוק', 'ตรวจ', 'افحص')) + '</button></div>';
    if (st.res) {
      var G = satGroups(), tA = 0, tR = 0, tN = 0;
      var keys = Object.keys(T).filter(function (k) { return T[k].m === 'field'; });
      h += '<div class="sp-wrap"><table class="sp-tbl" style="min-width:760px"><thead><tr><th>' + [tt('גידול באפליקציה', 'พืชในแอป', 'المحصول في التطبيق'), tt('חלקות', 'แปลง', 'قطع'), tt('דונם רשום', 'ดูนัมที่ลงทะเบียน', 'دونم مسجل'), tt('דונם פעיל (לוויין)', 'ดูนัมที่ปลูกจริง', 'دونم نشط'), tt('% פעיל (מתוך חלקות עם נתונים)', '% ปลูก', '% نشط'), tt('ירוק מ־ (חציון)', 'เขียวจาก', 'أخضر من'), tt('ירוק עד (חציון)', 'เขียวถึง', 'أخضر حتى'), tt('לשורת התוכנית', 'ไปยังแถว', 'إلى صف الخطة')].join('</th><th>') + '</th></tr></thead><tbody>';
      G.forEach(function (o) {
        tA += o.act; tR += o.reg; tN += o.nod;
        var opts = '<option value="">' + tt('— לא לתוכנית —', '— ไม่ใช้ —', '— لا —') + '</option>' + keys.map(function (k) { return '<option value="' + esc(k) + '"' + (st.target[o.crop] === k ? ' selected' : '') + '>' + esc(T[k].name) + '</option>'; }).join('');
        h += '<tr><td><button class="sp-tog" data-no-sticky data-sat-crop="' + esc(o.crop) + '">' + (st.openCrop[o.crop] ? '▾ ' : '▸ ') + esc(o.crop === '?' ? tt('לא מוגדר', 'ไม่ระบุ', 'غير محدد') : o.crop) + '</button></td><td class="n">' + o.plots.length + '</td>' +
          '<td class="n">' + num(o.reg, 0) + (o.nod ? ' <span class="sp-muted">(' + num(o.nod, 0) + ' ' + tt('בלי נתונים', 'ไม่มีข้อมูล', 'بلا بيانات') + ')</span>' : '') + '</td>' +
          '<td class="n"><b>' + num(o.act, 0) + '</b></td><td class="n">' + (o.reg - o.nod > 0 ? Math.round(o.act / (o.reg - o.nod) * 100) + '%' : '—') + '</td><td class="n">' + fmtDate(o.m0) + '</td><td class="n">' + fmtDate(o.m1) + '</td>' +
          '<td><select class="form-input" data-sat-target="' + esc(o.crop) + '">' + opts + '</select></td></tr>';
        if (st.openCrop[o.crop]) o.plots.forEach(function (r) {
          var stt = r.state === 'active' ? '🟢 ' + tt('מעובדת', 'ปลูก', 'مزروعة') + (r.cycles > 1 ? ' ×' + r.cycles : '') : r.state === 'idle' ? '⚪ ' + tt('לא עובדה', 'ไม่ได้ปลูก', 'غير مزروعة') : '❔ ' + tt('אין נתונים', 'ไม่มีข้อมูล', 'لا بيانات');
          h += '<tr class="sp-satsub"><td>' + esc(r.farm) + ' · ' + esc(r.name) + '</td><td>' + stt + '</td><td class="n">' + num(r.area, 1) + '</td><td class="n">' + (r.hi != null ? 'NDVI ' + r.lo.toFixed(2) + '–' + r.hi.toFixed(2) : '') + '</td><td class="n">' + (r.peakD ? fmtDate(r.peakD) : '') + '</td><td class="n">' + (r.g0 ? fmtDate(r.g0) : '') + '</td><td class="n">' + (r.g1 ? fmtDate(r.g1) : '') + '</td><td></td></tr>';
        });
      });
      h += '</tbody><tfoot><tr><td>' + tt('סה״כ', 'รวม', 'المجموع') + '</td><td></td><td class="n">' + num(tR, 0) + '</td><td class="n">' + num(tA, 0) + '</td><td class="n">' + (tR - tN > 0 ? Math.round(tA / (tR - tN) * 100) + '%' : '') + '</td><td></td><td></td><td></td></tr></tfoot></table></div>' +
        (st.prev ? satPrevHtml() : '<div class="sp-bar2"><button class="sp-btn" id="spSatReview" data-no-sticky>👁 ' + tt('הצג מה ישתנה בתוכנית', 'ดูสิ่งที่จะเปลี่ยน', 'اعرض ما سيتغير') + '</button></div>') +
        '<p class="sp-muted">' + tt('חלקה שעובדה רק בחלקה נספרת כולה (לפי ממוצע ה-NDVI שלה). שני מחזורים בשנה מסומנים ×2 ונספרים פעם אחת. עשבייה או כיסוי ירוק עלולים להיספר כגידול — כדאי לפתוח את הרשימה ולבדוק חלקות חשודות.', 'แปลงที่ปลูกบางส่วนนับทั้งแปลง', 'القطعة المزروعة جزئياً تُحسب كاملة') + '</p>';
    }
    return h + '</div>';
  }
  // Builds the proposed changes (nothing is written until they are confirmed).
  function satPlan() {
    var st = ui.sat, G = satGroups(), agg = {}, T = types();
    G.forEach(function (o) {
      var t = st.target[o.crop]; if (!t || !o.act) return;
      var a = agg[t] = agg[t] || { act: 0, g0: [], g1: [], crops: [] };
      a.act += o.act; a.g0 = a.g0.concat(o.g0); a.g1 = a.g1.concat(o.g1); a.crops.push(o.crop === '?' ? tt('לא מוגדר', 'ไม่ระบุ', 'غير محدد') : o.crop);
    });
    // the satellite period may be an earlier season than the plan's: its dates move forward to the plan's year
    var shift = 365 * (ui.y - Number(String(st.from).slice(0, 4)));
    return Object.keys(agg).map(function (t) {
      var a = agg[t]; a.g0.sort(); a.g1.sort();
      var rows = ui.data.rows.filter(function (r) { return r.t === t; }), r = rows[0];
      var it = { t: t, name: T[t].name, crops: a.crops.join(', '), many: rows.length > 1, exists: !!r,
        cur: r ? Number(r.area) || 0 : null, area: Math.round(a.act), useA: true, useD: false,
        curP: r ? r.plant : null, curH: r ? r.harv : null, plant: null, harv: null };
      if (a.g0.length && T[t].m === 'field') {
        it.plant = addDays(addDays(a.g0[Math.floor(a.g0.length / 2)], -21), shift);
        it.harv = addDays(a.g1[Math.floor(a.g1.length / 2)], shift);
      }
      return it;
    });
  }
  function satPrevHtml() {
    var P = ui.sat.prev;
    if (!P.length) return '<div class="sp-satprev"><p>⚠️ ' + tt('אף גידול לא משויך לשורה בתוכנית — בחרו שורה בעמודה האחרונה.', 'ไม่มีพืชที่จับคู่', 'لا محصول مرتبط') + '</p><div class="sp-bar2"><button class="sp-btn sp-ghost" id="spSatCancel" data-no-sticky>' + tt('סגור', 'ปิด', 'إغلاق') + '</button></div></div>';
    var ar = getComputedStyle(document.body).direction === 'rtl' ? ' ← ' : ' → ';
    var arrow = function (a, b) { return '<span class="sp-muted">' + a + '</span>' + ar + '<b>' + b + '</b>'; };
    var h = '<div class="sp-satprev"><div class="sp-h" style="margin-top:0">' + tt('לפני שמשנים — סמנו מה לקחת', 'เลือกสิ่งที่จะใช้', 'اختر ما ستستخدمه') + '</div>' +
      '<table class="sp-tbl"><thead><tr><th>' + [tt('שורה בתוכנית', 'แถว', 'الصف'), tt('מגיע מ־', 'จาก', 'من'), tt('שטח (דונם)', 'พื้นที่', 'المساحة'), tt('לקחת שטח', 'ใช้พื้นที่', 'خذ المساحة'), tt('שתילה', 'ปลูก', 'زراعة'), tt('קטיף', 'เก็บเกี่ยว', 'حصاد'), tt('לקחת תאריכים', 'ใช้วันที่', 'خذ التواريخ')].join('</th><th>') + '</th></tr></thead><tbody>';
    P.forEach(function (it, i) {
      var d = (it.area - (it.cur || 0));
      h += '<tr><td>' + esc(it.name) + (it.exists ? '' : ' <span class="sp-muted">(' + tt('שורה חדשה', 'แถวใหม่', 'صف جديد') + ')</span>') + (it.many ? ' <span class="sp-muted">(' + tt('השורה הראשונה', 'แถวแรก', 'الصف الأول') + ')</span>' : '') + '</td>' +
        '<td class="sp-muted">' + esc(it.crops) + '</td>' +
        '<td class="n">' + arrow(it.exists ? num(it.cur, 0) : '—', num(it.area, 0)) + (it.exists && d ? ' <span class="' + (d > 0 ? 'sp-up' : 'sp-dn') + '">(' + (d > 0 ? '+' : '') + num(d, 0) + ')</span>' : '') + '</td>' +
        '<td class="n"><input type="checkbox" data-sat-pa="' + i + '"' + (it.useA ? ' checked' : '') + '></td>' +
        '<td class="n">' + (it.plant ? arrow(fmtDate(it.curP), fmtDate(it.plant)) : '—') + '</td>' +
        '<td class="n">' + (it.harv ? arrow(fmtDate(it.curH), fmtDate(it.harv)) : '—') + '</td>' +
        '<td class="n">' + (it.plant ? '<input type="checkbox" data-sat-pd="' + i + '"' + (it.useD ? ' checked' : '') + '>' : '') + '</td></tr>';
    });
    return h + '</tbody></table><p class="sp-muted">' + tt('תאריכים מוצעים: שתילה = תחילת הירוק פחות 3 שבועות, קטיף = סוף הירוק (חציון החלקות הפעילות), מוזזים לשנת התוכנית.', 'วันที่ที่เสนอ', 'التواريخ المقترحة') + '</p>' +
      '<div class="sp-bar2"><button class="sp-btn sp-ghost" id="spSatCancel" data-no-sticky>✕ ' + tt('לא עכשיו', 'ไม่ใช่ตอนนี้', 'ليس الآن') + '</button>' +
      '<button class="sp-btn" id="spSatApply" data-no-sticky>✓ ' + tt('אשר והחל את המסומן', 'ยืนยันและใช้', 'أكّد وطبّق') + '</button></div></div>';
  }
  // Writes only what was ticked in the review.
  function satApply() {
    var st = ui.sat, P = st.prev || [], changed = 0;
    P.forEach(function (it) {
      if (!it.useA && !(it.useD && it.plant)) return;
      var r = ui.data.rows.filter(function (x) { return x.t === it.t; })[0];
      if (!r) { r = newRow(it.t); ui.data.rows.push(r); }
      if (it.useA) { r.area = it.area; r.on = true; }
      if (it.useD && it.plant) { r.plant = it.plant; r.harv = it.harv; }
      changed++;
    });
    st.prev = null;
    if (!changed) { toast(tt('לא סומן דבר — התוכנית לא השתנתה', 'ไม่มีการเปลี่ยนแปลง', 'لم يتغير شيء')); paint(); return; }
    markDirty(); paint();
    toast('✅ ' + changed + ' ' + tt('שורות עודכנו מהלוויין', 'แถวอัปเดตจากดาวเทียม', 'صفوف حُدّثت من القمر الصناعي'));
  }

  function months() {
    return [tt('ספט׳', 'ก.ย.', 'أيلول'), tt('אוק׳', 'ต.ค.', 'تشرين1'), tt('נוב׳', 'พ.ย.', 'تشرين2'), tt('דצמ׳', 'ธ.ค.', 'كانون1'), tt('ינו׳', 'ม.ค.', 'كانون2'), tt('פבר׳', 'ก.พ.', 'شباط'),
      tt('מרץ', 'มี.ค.', 'آذار'), tt('אפר׳', 'เม.ย.', 'نيسان'), tt('מאי', 'พ.ค.', 'أيار'), tt('יוני', 'มิ.ย.', 'حزيران'), tt('יולי', 'ก.ค.', 'تموز'), tt('אוג׳', 'ส.ค.', 'آب')];
  }
  function pct(x) { return Math.min(100, Math.max(0, x / SPAN * 100)); }
  function gridHtml() {
    return months().map(function (_, k) { return '<span class="sp-gl" style="inset-inline-start:' + pct(Math.round((Date.UTC(ui.y, 8 + k, 1) - S0()) / DAY)) + '%"></span>'; }).join('');
  }
  function barHtml(x, col, top, h, label, note) {
    var s = pct(x[0]), e = pct(x[1] + 1);
    if (e <= s) return '';
    return '<span class="sp-bar' + (note ? ' note' : '') + '" style="inset-inline-start:' + s + '%;width:' + (e - s) + '%;top:' + top + 'px;height:' + h + 'px;line-height:' + h + 'px;' +
      (note ? 'border-color:' + col : 'background:' + col) + '">' + esc(label || '') + '</span>';
  }

  function update() {
    var D = ui.data, P = D.params, C = D.rows.map(calc), act = [], T = types();
    var tH = 0, tP = 0, tA = 0;
    D.rows.forEach(function (r, i) {
      var c = C[i];
      var w = document.getElementById('spW' + i); if (w) w.textContent = tt('ניטור', 'ติดตาม', 'رصد') + ': ' + (c.iv.length ? ivText(c.iv) : tt('אין פס בתמחור', 'ไม่มีแถบคิดราคา', 'لا شريط مسعّر'));
      function set(k, v) { var el = document.getElementById('spO' + i + k); if (el) el.innerHTML = v; }
      var kd = document.getElementById('spK' + i);
      if (kd) kd.textContent = c.pts + ' ' + tt('נק׳ לביקור', 'จุด/ครั้ง', 'نقطة/زيارة') + ' · ' + num(c.dph, 1) + ' ' + tt('ד׳ לשעה', 'ดูนัม/ชม.', 'دونم/ساعة');
      set('h', num(c.hv, 2)); set('w', c.weeks); set('s', num(c.hrs, 0));
      set('r', '₪' + num(c.rateEff, 1)); set('m', c.bill === 'season' ? '' : '× ' + c.bm + ' ' + tt('חודשים', 'เดือน', 'أشهر'));
      set('q', '₪' + num(c.hourly, 0)); set('v', '₪' + num(c.pdv, 1)); set('d', '<b>' + money(c.pd) + '</b>'); set('p', '<b>' + money(c.price) + '</b>');
      if (r.on) { act.push([r, c]); tH += c.hrs; tP += c.price; tA += Number(r.area) || 0; }
    });
    document.getElementById('spFa').textContent = num(tA, 0);
    document.getElementById('spFh').textContent = num(tH, 0);
    document.getElementById('spFd').textContent = tA ? money(tP / tA) : '—';
    document.getElementById('spFp').textContent = money(tP);
    document.getElementById('spFq').textContent = tH ? '₪' + num(tP / tH, 0) : '—';
    // what the income leaves once the year's vehicle cost is paid
    var veh = (Number(P.veh) || 0) * (Number(P.cars) || 0), net = tP - veh;
    document.getElementById('spEcon').innerHTML =
      '<span>' + tt('הכנסה לעונה', 'รายได้ทั้งฤดู', 'دخل الموسم') + ': <b>' + money(tP) + '</b></span>' +
      '<span>' + tt('₪ לשעה', '₪/ชม.', '₪/ساعة') + (P.mode === 'dunam' ? ' (' + tt('נגזר', 'คำนวณ', 'مشتق') + ')' : '') + ': <b>' + (tH ? '₪' + num(tP / tH, 0) : '—') + '</b></span>' +
      '<span>' + tt('רכב לשנה', 'ค่ารถต่อปี', 'المركبة سنوياً') + ': <b>' + money(veh) + '</b>' + (tH ? ' (₪' + num(veh / tH, 0) + ' ' + tt('לשעת עבודה', 'ต่อชม.งาน', 'لساعة عمل') + ')' : '') + '</span>' +
      '<span>' + tt('נשאר אחרי רכב', 'เหลือหลังค่ารถ', 'المتبقي بعد المركبة') + ': <b' + (net < 0 ? ' class="neg"' : '') + '>' + money(net) + '</b></span>' +
      '<span>' + tt('נטו לשעה אחרי רכב', 'สุทธิต่อชม.หลังค่ารถ', 'صافي الساعة بعد المركبة') + ': <b' + (net < 0 ? ' class="neg"' : '') + '>' + (tH ? '₪' + num(net / tH, 0) : '—') + '</b></span>';

    brTable(D, C, tP);
    var wk = []; for (var w = 0; w < NW; w++) wk.push(0);
    act.forEach(function (a) { a[1].wk.forEach(function (v, j) { wk[j] += v; }); });
    var peak = Math.max.apply(null, wk), pw = wk.indexOf(peak), cap = P.dps * P.hpd;
    document.getElementById('spKt').textContent = money(tP);
    document.getElementById('spKh').textContent = num(tH, 0);
    document.getElementById('spKhL').textContent = tt('שעות בעונה', 'ชม.ทั้งฤดู', 'ساعات الموسم') + ' (' + num(tH / (P.hpd || 8), 0) + ' ' + tt('ימי עבודה', 'วันทำงาน', 'أيام عمل') + ')';
    document.getElementById('spKp').textContent = num(peak, 0) + ' ' + tt('שעות', 'ชม.', 'ساعات');
    document.getElementById('spKpL').textContent = tt('בשבוע השיא', 'สัปดาห์สูงสุด', 'في أسبوع الذروة') + (peak ? ' (' + dm(pw * 7) + ')' : '');
    document.getElementById('spKs').textContent = cap ? Math.max(peak ? 1 : 0, Math.ceil(peak / cap - 1e-9)) : '—';

    // insight: per-dunam season price by crop family
    var fam = {};
    act.forEach(function (a) { var g = T[a[0].t].g; fam[g] = fam[g] || { a: 0, p: 0 }; fam[g].a += Number(a[0].area) || 0; fam[g].p += a[1].price; });
    var parts = ['date', 'field', 'vine', 'mango'].filter(function (g) { return fam[g] && fam[g].a; }).map(function (g) { return grpName(g) + ' <b>' + money(fam[g].p / fam[g].a) + '</b> ' + tt('לדונם לעונה', '/ดูนัม/ฤดู', '/دونم/موسم'); });
    var tail = '';
    if (fam.date && fam.field && fam.date.a && fam.field.a && fam.date.p) {
      var ratio = (fam.field.p / fam.field.a) / (fam.date.p / fam.date.a);
      if (ratio > 1) tail = ' — ' + tt('דונם גד״ש עולה פי', 'พืชไร่แพงกว่า', 'الحقلي أغلى بـ') + ' ' + num(ratio) + ' ' + tt('מדונם תמרים: עונה ארוכה יותר ופחות דונם לשעה.', 'เท่าของอินทผลัม', 'مرة من التمور');
    }
    document.getElementById('spIns').innerHTML = parts.length ? parts.join(' · ') + tail : tt('סמנו לפחות גידול אחד בטבלה.', 'เลือกพืชอย่างน้อยหนึ่งชนิด', 'اختر محصولاً واحداً على الأقل');

    // gantt tracks: crop period behind, priced sub-bars stacked in lanes;
    // an open crop also draws every sub-bar on its own line.
    var grid = gridHtml();
    if (ui.cw != null && ui.cw >= NW) ui.cw = null;
    var curHtml = ui.cw == null ? '' : '<span class="sp-cur" style="inset-inline-start:' + pct(ui.cw * 7 + 3.5) + '%"></span>';
    D.rows.forEach(function (r, i) {
      var trk = document.getElementById('spT' + i); if (!trk) return;
      var col = COL[T[r.t].g], sk = spanKeys(r), cs = pct(off(r[sk[0]])), ce = pct(off(r[sk[1]]) + 1);
      var crop = ce > cs ? '<span class="sp-cb" style="inset-inline-start:' + cs + '%;width:' + (ce - cs) + '%;background:' + col + '"></span>' : '';
      var iv = ivs(r), n = Math.max(1, iv.length), lane = Math.max(5, Math.floor(24 / n));
      var dl = num(r.area, 0) + ' ' + tt('ד׳', 'ดูนัม', 'دونم');
      trk.innerHTML = grid + crop + iv.map(function (x, k) { return barHtml(x, col, 3 + k * lane, lane - 1, n <= 2 ? (k ? x[2] : dl + (x[2] ? ' · ' + x[2] : '')) : (k ? '' : dl), false); }).join('') + curHtml;
      (r.subs || []).forEach(function (sb, j) {
        var st = document.getElementById('spT' + i + '_' + j); if (!st) return;
        st.innerHTML = grid + crop + barHtml(subSpan(r, sb), col, 3, 14, sb.pr ? '₪' : '', !sb.pr) + curHtml;
      });
    });

    // weekly load
    var top = Math.max(peak, cap || 1) * 1.12;
    document.getElementById('spCols').innerHTML = wk.map(function (_, j) {
      return '<div class="sp-col" title="' + dm(j * 7) + ': ' + num(wk[j], 0) + '">' + act.map(function (a) {
        var v = a[1].wk[j]; return v ? '<i style="height:' + (v / top * 100) + '%;background:' + COL[T[a[0].t].g] + '"></i>' : '';
      }).join('') + '</div>';
    }).join('') + (cap ? '<div class="sp-cap" style="bottom:' + (cap / top * 100) + '%"><em>' + tt('פקח אחד', 'ผู้ตรวจ 1 คน', 'مراقب واحد') + ': ' + num(cap, 0) + '</em></div>' : '') + curHtml;

    // dunams under priced monitoring per week, stacked by crop
    var dw = []; for (var q = 0; q < NW; q++) dw.push(0);
    act.forEach(function (a) { a[1].wk.forEach(function (v, j) { if (v) dw[j] += Number(a[0].area) || 0; }); });
    var dmax = Math.max.apply(null, dw), dtop = (dmax || 1) * 1.08;
    document.getElementById('spDun').innerHTML = wk.map(function (_, j) {
      return '<div class="sp-col" title="' + dm(j * 7) + ': ' + num(dw[j], 0) + '">' + act.map(function (a) {
        return a[1].wk[j] ? '<i style="height:' + ((Number(a[0].area) || 0) / dtop * 100) + '%;background:' + COL[T[a[0].t].g] + ';opacity:.75"></i>' : '';
      }).join('') + '</div>';
    }).join('') + (dmax ? '<span class="sp-max">' + tt('שיא', 'สูงสุด', 'ذروة') + ' ' + num(dmax, 0) + ' ' + tt('ד׳', 'ดูนัม', 'دونم') + '</span>' : '') + curHtml;

    // cursor readout
    var cb = document.getElementById('spCurBox');
    if (ui.cw == null) cb.innerHTML = '<span class="sp-muted">' + tt('לחצו על שבוע בלוח או בגרפים לפירוט: גידולים פעילים, דונמים, שעות ופקחים.', 'กดที่สัปดาห์เพื่อดูรายละเอียด', 'اضغط على أسبوع للتفاصيل') + '</span>';
    else {
      var cw = ui.cw, live = act.filter(function (a) { return a[1].wk[cw]; });
      cb.innerHTML = '<b>' + tt('שבוע של', 'สัปดาห์ของ', 'أسبوع') + ' ' + dm(cw * 7) + '</b> · ' +
        (live.length ? live.map(function (a) {
          return '<span class="ci"><i style="background:' + COL[T[a[0].t].g] + '"></i>' + esc(rowName(a[0])) + ' — ' + num(a[0].area, 0) + ' ' + tt('ד׳', 'ดูนัม', 'دونم') + ', ' + num(a[1].wk[cw], 1) + ' ' + tt('שעות', 'ชม.', 'ساعات') + '</span>';
        }).join('') : tt('אין ניטור בשבוע זה', 'ไม่มีการติดตาม', 'لا رصد هذا الأسبوع')) +
        '<br><b>' + tt('סה״כ', 'รวม', 'المجموع') + ': ' + num(dw[cw], 0) + ' ' + tt('ד׳', 'ดูนัม', 'دونم') + ' · ' + num(wk[cw], 1) + ' ' + tt('שעות', 'ชม.', 'ساعات') +
        ' · ' + (cap ? Math.max(wk[cw] ? 1 : 0, Math.ceil(wk[cw] / cap - 1e-9)) : '—') + ' ' + tt('פקחים', 'ผู้ตรวจ', 'مراقبون') + '</b> ' +
        '<button class="sp-x" data-no-sticky data-sp-curx="1" title="' + tt('נקה', 'ล้าง', 'مسح') + '">✕</button>';
    }
    var gs = {}; act.forEach(function (a) { gs[T[a[0].t].g] = 1; });
    document.getElementById('spLeg').innerHTML = Object.keys(gs).map(function (g) { return '<span><i style="background:' + COL[g] + '"></i>' + grpName(g) + '</span>'; }).join('') +
      '<span><i style="background:#888;opacity:.25"></i>' + tt('תקופת הגידול', 'ช่วงปลูก', 'فترة المحصول') + '</span>' +
      '<span><i style="border:1.5px solid #888;background:#f2efe8"></i>' + tt('פס הערה (לא בתמחור)', 'แถบหมายเหตุ', 'شريط ملاحظة') + '</span>' +
      '<span><i style="background:#e4002b"></i>' + tt('יכולת פקח אחד', 'ความสามารถผู้ตรวจ 1 คน', 'قدرة مراقب واحد') + '</span>';
  }

  // One line per branch: its rate, basis and visits (editable for all its rows at once) and what it brings in.
  function brCommon(rows, k) {
    var v = rows.map(function (r) { return k === 'bill' ? billOf(r) : Number(r[k]) || 0; });
    return v.every(function (x) { return x === v[0]; }) ? v[0] : null;
  }
  function brTable(D, C, tP) {
    var el = document.getElementById('spBr'); if (!el) return;
    var T = types(), dun = D.params.mode === 'dunam', G = {};
    D.rows.forEach(function (r, i) {
      var g = T[r.t].g, o = G[g] = G[g] || { rows: [], a: 0, p: 0, h: 0, mo: 0 };
      o.rows.push(r);
      if (!r.on) return;
      var c = C[i], a = Number(r.area) || 0;
      o.a += a; o.p += c.price; o.h += c.hrs; if (c.bill !== 'season') o.mo += (Number(r.rate) || 0) * a;
    });
    var gs = ['date', 'field', 'vine', 'mango'].filter(function (g) { return G[g]; });
    var h = '<thead><tr><th>' + [tt('ענף', 'สาขา', 'الفرع'), tt('דונם', 'ดูนัม', 'دونم'), tt('₪ לדונם', '₪/ดูนัม', '₪/دونم'), tt('חיוב לפי', 'คิดตาม', 'الفوترة حسب'), tt('ביקורים בשבוע', 'ครั้ง/สัปดาห์', 'زيارات أسبوعياً'),
      tt('חיוב חודשי', 'ต่อเดือน', 'شهرياً'), tt('הכנסה לעונה', 'รายได้ฤดู', 'دخل الموسم'), tt('שעות', 'ชม.', 'ساعات'), tt('₪ לשעה', '₪/ชม.', '₪/ساعة'), tt('חלק מההכנסה', 'สัดส่วน', 'الحصة')].join('</th><th>') + '</th></tr></thead><tbody>';
    gs.forEach(function (g) {
      var o = G[g], rr = o.rows, cr = brCommon(rr, 'rate'), cb = brCommon(rr, 'bill'), cv = brCommon(rr, 'vpw');
      var mixed = tt('שונה בין שורות', 'ต่างกัน', 'مختلف');
      h += '<tr><td><span class="sp-dot" style="background:' + COL[g] + '"></span><b>' + grpName(g) + '</b> <span class="sp-muted">(' + rr.length + ')</span></td>' +
        '<td class="n">' + num(o.a, 0) + '</td>' +
        '<td class="sp-num">' + (dun ? '<input class="form-input sp-sm" type="number" step="0.5" data-sp-g="' + g + ':rate" value="' + (cr == null ? '' : cr) + '" placeholder="' + mixed + '">' : '—') + '</td>' +
        '<td>' + (dun ? '<select class="form-input sp-bill" data-sp-g="' + g + ':bill">' + (cb == null ? '<option value="" selected>' + mixed + '</option>' : '') + BILLS.map(function (b) { return '<option value="' + b + '"' + (cb === b ? ' selected' : '') + '>' + billName(b) + '</option>'; }).join('') + '</select>' : '—') + '</td>' +
        '<td class="sp-num"><input class="form-input sp-sm" type="number" step="0.5" min="0" data-sp-g="' + g + ':vpw" value="' + (cv == null ? '' : cv) + '" placeholder="' + mixed + '"></td>' +
        '<td class="n">' + (dun && o.mo ? money(o.mo) : '—') + '</td>' +
        '<td class="n"><b>' + money(o.p) + '</b></td><td class="n">' + num(o.h, 0) + '</td>' +
        '<td class="n">' + (o.h ? '₪' + num(o.p / o.h, 0) : '—') + '</td><td class="n">' + (tP ? Math.round(o.p / tP * 100) + '%' : '—') + '</td></tr>';
    });
    el.innerHTML = h + '</tbody>';
  }
  function pricingLine() {
    var P = ui.data.params, veh = (Number(P.veh) || 0) * (Number(P.cars) || 0);
    var how = P.mode === 'dunam'
      ? tt('תמחור לפי ₪ לדונם', 'คิดราคาตามดูนัม', 'تسعير حسب الدونم') + ': ' + ['date', 'field', 'vine', 'mango'].map(function (g) {
          var rr = ui.data.rows.filter(function (r) { return r.on && types()[r.t].g === g; }); if (!rr.length) return '';
          var cr = brCommon(rr, 'rate'), cb = brCommon(rr, 'bill');
          return grpName(g) + ' ' + (cr == null ? tt('לפי גידול', 'ตามพืช', 'حسب المحصول') : money(cr)) + (cb ? (cb === 'season' ? ' ' + tt('לעונה', 'ต่อฤดู', 'للموسم') : ' ' + tt('לחודש', 'ต่อเดือน', 'شهرياً') + ' × ' + (cb === 'year' ? '12' : tt('חודשי ניטור', 'เดือนที่ติดตาม', 'أشهر الرصد'))) : '');
        }).filter(Boolean).join(' · ')
      : tt('עלות שעה', 'ค่าแรง/ชม.', 'تكلفة الساعة') + ' ' + money(P.rate) + ' | ' + tt('רווח', 'กำไร', 'ربح') + ' ' + P.mg + '%';
    return how + ' | ' + P.fix + ' ' + tt('שעות קבועות לביקור', 'ชม.คงที่ต่อครั้ง', 'ساعات ثابتة/زيارة') + ' | ' + tt('רכב לשנה', 'ค่ารถต่อปี', 'المركبة سنوياً') + ' ' + money(veh);
  }
  function totals() {
    var tP = 0, tH = 0;
    ui.data.rows.forEach(function (r) { if (!r.on) return; var c = calc(r); tP += c.price; tH += c.hrs; });
    var veh = (Number(ui.data.params.veh) || 0) * (Number(ui.data.params.cars) || 0);
    return { tP: tP, tH: tH, veh: veh, net: tP - veh };
  }
  function summaryText() {
    var P = ui.data.params, tP = 0;
    var lines = [tt('תכנון פיקוח מזיקים — עונת', 'แผนติดตามศัตรูพืช ฤดู', 'خطة رصد الآفات — موسم') + ' ' + ui.y + '/' + String(ui.y + 1).slice(2),
      pricingLine(), ''];
    ui.data.rows.forEach(function (r) {
      if (!r.on) return;
      var c = calc(r); tP += c.price;
      lines.push(rowName(r) + ' — ' + r.area + ' ' + tt('ד׳', 'ดูนัม', 'دونم') + ' | ' + tt('גידול', 'ปลูก', 'محصول') + ' ' + cropLen(r) + ' ' + tt('ימים', 'วัน', 'أيام') + ' | ' + tt('ניטור', 'ติดตาม', 'رصد') + ' ' + ivText(c.iv) +
        ' | ' + c.pts + ' ' + tt('נק׳ לביקור', 'จุด/ครั้ง', 'نقطة/زيارة') + ' (' + r.dpp + ' ' + tt('ד׳ לנקודה', 'ดูนัม/จุด', 'دونم/نقطة') + ', ' + r.min + ' ' + tt('דק׳', 'นาที', 'دقيقة') + ')' +
        ' | ' + c.weeks + ' ' + tt('שבועות', 'สัปดาห์', 'أسابيع') + ', ' + num(c.hrs, 0) + ' ' + tt('שעות', 'ชม.', 'ساعات') +
        ' | ₪' + num(c.hourly, 0) + ' ' + tt('לשעה', '/ชม.', '/ساعة') + ' | ₪' + num(c.pdv, 1) + ' ' + tt('לדונם לביקור', '/ดูนัม/ครั้ง', '/دونم/زيارة') + ' | ' + money(c.pd) + ' ' + tt('לדונם לעונה', '/ดูนัม/ฤดู', '/دونم/موسم') + ' | ' + tt('מחיר סגור', 'ราคาเหมา', 'سعر مغلق') + ' ' + money(c.price));
      (r.subs || []).filter(function (sb) { return !sb.pr; }).forEach(function (sb) { var x = subSpan(r, sb); lines.push('   · ' + (sb.name || '') + ' ' + dm(x[0]) + '–' + dm(x[1])); });
    });
    var T0 = totals();
    lines.push('', tt('סה״כ מחיר סגור לעונה', 'รวมราคาเหมาทั้งฤดู', 'مجموع السعر المغلق') + ': ' + money(tP) + (T0.tH ? ' (₪' + num(tP / T0.tH, 0) + ' ' + tt('לשעה', '/ชม.', '/ساعة') + ')' : ''),
      tt('אחרי רכב', 'หลังค่ารถ', 'بعد المركبة') + ' (' + money(T0.veh) + '): ' + money(T0.net) + (T0.tH ? ' (₪' + num(T0.net / T0.tH, 0) + ' ' + tt('לשעה', '/ชม.', '/ساعة') + ')' : ''));
    return lines.join('\n');
  }

  function printReport() {
    var title = tt('תכנון ותמחור פיקוח מזיקים', 'วางแผนและคิดราคาการติดตามศัตรูพืช', 'تخطيط وتسعير رصد الآفات') + ' — ' + ui.y + '/' + String(ui.y + 1).slice(2);
    var tP = 0, tA = 0;
    var body = ui.data.rows.filter(function (r) { return r.on; }).map(function (r) {
      var c = calc(r); tP += c.price; tA += Number(r.area) || 0;
      var notes = (r.subs || []).filter(function (sb) { return !sb.pr; }).map(function (sb) { var x = subSpan(r, sb); return esc(sb.name || '') + ' ' + dm(x[0]) + '–' + dm(x[1]); }).join('<br>');
      return '<tr><td>' + esc(rowName(r)) + '</td><td>' + r.area + '</td><td>' + cropLen(r) + '</td><td>' + esc(ivText(c.iv)) + (notes ? '<br><small style="color:#777">' + notes + '</small>' : '') + '</td><td>' + r.dpp + ' / ' + r.min + ' / ' + (r.hot || 0) + ' / ' + (r.plants || 0) + ' → ' + c.pts + '</td><td>' + num(c.hv, 2) +
        '</td><td>' + c.weeks + '</td><td>' + num(c.hrs, 0) + '</td><td>₪' + num(c.pdv, 1) + '</td><td><b>' + money(c.pd) + '</b></td><td><b>' + money(c.price) + '</b></td></tr>';
    }).join('');
    var P = ui.data.params;
    var html = '<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' +
      'body{font-family:Rubik,Arial,sans-serif;margin:14px;color:#222;}h1{font-size:1.1rem;color:#0c3b30;}p{font-size:.75rem;color:#555;}' +
      'table{width:100%;border-collapse:collapse;font-size:.72rem;}th{background:#e1eee8;text-align:right;padding:5px;}td{padding:5px;border-bottom:1px solid #ddd;vertical-align:top;}' +
      'tr.tot td{font-weight:700;background:#eef6f1;}@page{size:A4 landscape;margin:10mm;}</style></head><body><h1>' + esc(title) + '</h1>' +
      '<p>' + esc(pricingLine()) + '</p>' +
      (function () { var T0 = totals(); return '<p><b>' + tt('הכנסה', 'รายได้', 'الدخل') + ' ' + money(T0.tP) + (T0.tH ? ' · ₪' + num(T0.tP / T0.tH, 0) + ' ' + tt('לשעה', '/ชม.', '/ساعة') : '') + ' · ' + tt('רכב', 'รถ', 'مركبة') + ' ' + money(T0.veh) + ' · ' + tt('נשאר אחרי רכב', 'เหลือหลังค่ารถ', 'المتبقي بعد المركبة') + ' ' + money(T0.net) + (T0.tH ? ' (₪' + num(T0.net / T0.tH, 0) + ' ' + tt('לשעה', '/ชม.', '/ساعة') + ')' : '') + '</b></p>'; })() +
      '<table><thead><tr><th>' + [tt('גידול', 'พืช', 'المحصول'), tt('שטח (ד׳)', 'พื้นที่', 'المساحة'), tt('אורך גידול (ימים)', 'ระยะปลูก (วัน)', 'مدة المحصول (أيام)'), tt('חלון ניטור', 'ช่วงติดตาม', 'نافذة المراقبة'), tt('מפתח: ד׳ לנקודה / דק׳ / מכוונות / עצים → נקודות', 'แผนสุ่ม', 'مفتاح العينات'),
        tt('שעות לביקור', 'ชม./ครั้ง', 'ساعات/زيارة'), tt('שבועות', 'สัปดาห์', 'أسابيع'), tt('שעות בעונה', 'ชม.ทั้งฤดู', 'ساعات الموسم'), tt('₪ לדונם לביקור', '₪/ดูนัม/ครั้ง', '₪/دونم/زيارة'),
        tt('₪ לדונם לעונה', '₪/ดูนัม/ฤดู', '₪/دونم/موسم'), tt('מחיר סגור', 'ราคาเหมา', 'سعر مغلق')].join('</th><th>') + '</th></tr></thead><tbody>' + body +
      '<tr class="tot"><td>' + tt('סה״כ', 'รวม', 'المجموع') + '</td><td>' + num(tA, 0) + '</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td>' + (tA ? money(tP / tA) : '') + '</td><td>' + money(tP) + '</td></tr></tbody></table></body></html>';
    if (window.Util && typeof Util.exportReport === 'function') Util.exportReport(html, 'scout-plan-' + ui.y + '.html');
  }

  function open() {
    if (!isMgr()) { toast('⛔ ' + tt('אין הרשאה', 'ไม่มีสิทธิ์', 'لا صلاحية')); return; }
    ensureCss();
    load().then(paint);
  }

  return { open: open };
})();
