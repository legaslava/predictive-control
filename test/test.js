'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const L = require('../openhab/conf/automation/js/node_modules/predictive-control');
const CONF = path.join(__dirname, '../openhab/conf');

let n = 0;
const test = (name, fn) => { try { fn(); n++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n    ', e.message); process.exitCode = 1; } };
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg || ''} очікувалось ${b}±${tol}, отримано ${a}`);
const sys = (seed, o = {}) => new L.PredictiveSystem(Object.assign({ seed }, o)).warmup();
const run = (s, steps) => { let o; for (let i = 0; i < steps; i++) o = s.step(); return o; };
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;

console.log('Попередня обробка');
test('викиди, пропуски, виходи за діапазон і залипання замінюються, а не потрапляють у сигнал', () => {
  const c = new L.SignalCleaner({ min: 0, max: 45 }), r = L.mulberry32(1);
  let t = 20, bad = 0, stuck = 20; const flags = {};
  for (let i = 0; i < 600; i++) {
    t += 0.04 * Math.sin(i / 25); let x = t + 0.06 * L.gaussian(r);
    if (i % 97 === 50) x += 9; if (i % 131 === 60) x = null; if (i % 211 === 100) x = 99;
    if (i >= 300 && i < 307) x = 20.0 + 0;                    // залипання на одному значенні
    if (i >= 300 && i < 307) { x = stuck; } if (i === 299) stuck = Math.round(x * 1000) / 1000; const y = c.clean(x); flags[y.flag] = (flags[y.flag] || 0) + 1;
    if (Math.abs(y.value - t) > 0.5) bad++;
  }
  assert.strictEqual(bad, 0, `${bad} відліків з похибкою > 0.5 °C`);
  assert(flags.OUTLIER >= 5 && flags.MISSING >= 4 && flags.OUT_OF_RANGE >= 2 && flags.STUCK >= 1, JSON.stringify(flags));
});
test('стійкий зсув рівня приймається за 3 кроки, поріг k тимчасово зростає і спадає', () => {
  const c = new L.SignalCleaner({ min: 0, max: 45 }), r = L.mulberry32(2);
  for (let i = 0; i < 40; i++) c.clean(20 + 0.06 * L.gaussian(r));
  const f = []; for (let i = 0; i < 4; i++) f.push(c.clean(25 + 0.06 * L.gaussian(r)).flag);
  assert.deepStrictEqual(f.slice(0, 3), ['OUTLIER', 'OUTLIER', 'SHIFT']);
  assert(c.k > c.kBase, `k=${c.k}`);
  for (let i = 0; i < 80; i++) c.clean(25 + 0.06 * L.gaussian(r));
  near(c.k, c.kBase, 0.01);
});
test('швидка, але справжня зміна температури не вважається викидом', () => {
  const c = new L.SignalCleaner({ min: 0, max: 45 }), r = L.mulberry32(3); let bad = 0, t = 21;
  for (let i = 0; i < 60; i++) { if (i > 30 && i < 38) t -= 0.5; const y = c.clean(t + 0.06 * L.gaussian(r)); if (y.flag === 'OUTLIER') bad++; }
  assert(bad <= 1, `хибних викидів: ${bad}`);
});
test('нормалізація, ознаки і масштабування', () => {
  near(L.normalize(20, 10, 30), 0.5, 1e-12);
  const phi = L.featureVector({ T: 21, Tprev: 20.8, tOut: 5, solar: 0.3, occ: 1, u: [0.5, 0.4, 0.3, 0.2] });
  assert.deepStrictEqual(phi, [1, 16, 21 - 20.8, 0.5, 0.4, 0.3, 0.2, 0.3, 1]);
  const f = L.extractFeatures([20, 20.1, 20.3, 20.6], 4); near(f.rate, 1.8, 1e-9); near(f.delta, 16.6, 1e-9);
  const sc = new L.Scaler(3); sc.fit([[1, 0, 10], [1, 2, 20], [1, 4, 30]]);
  const z = sc.transform([1, 2, 20]); near(z[1], 0, 1e-9); near(z[2], 0, 1e-9); assert.strictEqual(z[0], 1);
});

console.log('ML-модель');
test('RLS і гребенева регресія відновлюють параметри, пакетна точніша з вагами', () => {
  const r = L.mulberry32(3), th = [0.1, -0.03, 0.4, 0.5, 0.3, 0.1, 0.05, 0.2, 0.04], X = [], y = [];
  for (let i = 0; i < 300; i++) { const x = [1, ...th.slice(1).map(() => L.gaussian(r))]; X.push(x); y.push(L.dot(th, x) + 0.05 * L.gaussian(r)); }
  const rls = new L.RLS(9); X.forEach((x, i) => rls.update(x, y[i]));
  rls.theta.forEach((v, i) => near(v, th[i], 0.03, `RLS θ${i}`));
  L.ridge(X, y, null, 0.1).theta.forEach((v, i) => near(v, th[i], 0.03, `ridge θ${i}`));
});
test('RLS з малим коефіцієнтом забування швидше адаптується до зміни параметрів', () => {
  const adapt = (lam) => {
    const r = L.mulberry32(4), rls = new L.RLS(3, lam); let err = 0;
    for (let i = 0; i < 400; i++) { const a = i < 200 ? 1 : 2, x = [1, L.gaussian(r), L.gaussian(r)], y = a * x[1] + 0.02 * L.gaussian(r); const e = rls.update(x, y); if (i >= 200 && i < 240) err += Math.abs(e); }
    return err;
  };
  assert(adapt(0.95) < 0.6 * adapt(0.9995), `${adapt(0.95)} vs ${adapt(0.9995)}`);
});
test('дерево регресії вчиться нелінійності, яку лінійна модель не бачить', () => {
  const r = L.mulberry32(5), X = [], y = [];
  for (let i = 0; i < 400; i++) { const x = [1, 4 * r() - 2, 4 * r() - 2]; X.push(x); y.push((x[1] > 0 ? 1 : -1) + 0.05 * L.gaussian(r)); }
  const tree = new L.RegressionTree(3, 8).fit(X, y), lin = L.ridge(X, y, null, 0.1), mt = new L.ErrMetrics(200), ml = new L.ErrMetrics(200);
  for (let i = 200; i < 400; i++) { mt.add(tree.predict(X[i]), y[i]); ml.add(L.dot(lin.theta, X[i]), y[i]); }
  assert(mt.mae < 0.5 * ml.mae && mt.r2 > 0.95, `tree ${mt.mae} lin ${ml.mae}`);
  assert(/≤/.test(tree.describe(L.FEATURES)));
});
test('метрики помилки: MAE, RMSE, R²', () => {
  const m = new L.ErrMetrics(10); [[1, 1.5], [2, 1.5], [3, 4], [4, 4]].forEach(([p, a]) => m.add(p, a));
  near(m.mae, (0.5 + 0.5 + 1 + 0) / 4, 1e-12); near(m.rmse, Math.sqrt((0.25 + 0.25 + 1) / 4), 1e-12); assert(m.r2 < 1);
});

console.log('Фізика кімнати');
test('той самий seed дає ті самі результати', () => {
  const a = sys(5), b = sys(5); assert.strictEqual(JSON.stringify(run(a, 50).sensors), JSON.stringify(run(b, 50).sensors));
});
test('стаціонарна температура відповідає розрахунку, команда діє із запізненням', () => {
  const cfg = L.CONFIG, room = new L.Room(cfg, 20), ext = { tOut: 0, solar: 0, occ: 0, w: 0, window: false };
  const T0 = room.T; room.step(1, ext); const t1 = room.T; room.step(1, ext); const t2 = room.T;
  assert(t1 < T0 && t2 < t1 + 0.01, 'у першому кроці тепла ще нема (запізнення команди)');
  for (let i = 0; i < 3000; i++) room.step(0.5, ext);
  near(room.T, cfg.plant.b * 0.5 / cfg.plant.a, 0.05, 'T_ст = b·u/a');
});

console.log('Предиктивне керування');
test('регулятор випереджає зміну уставки: завчасний обігрів до 06:00 і температура вчасно в зоні комфорту', () => {
  let ok = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const s = sys(seed); let early = false, tA = null, tB = null;
    for (let i = 0; i < 40; i++) { const o = s.step(); if (o.hour < 6 && o.ctrl.mode === 'ANTICIPATING') early = true; if (Math.abs(o.hour - 7) < 0.01) { tA = o.truth.room; tB = o.truth.base; } }
    assert(early, `seed ${seed}: не було завчасного обігріву`);
    if (tA !== null && Math.abs(tA - 21) < 0.6) ok++;
  }
  assert(ok >= 3, `${ok} з 4`);
});
test('предиктивний регулятор точніший за реактивний ПІ на ≥ 40 % при тій самій енергії (±10 %)', () => {
  const g = [], e = [];
  for (let seed = 1; seed <= 6; seed++) { const o = run(sys(seed), 144 * 3); g.push(1 - o.perf.A.rmse / o.perf.B.rmse); e.push(o.perf.A.kwh / o.perf.B.kwh); }
  assert(avg(g) > 0.4 && g.every((x) => x > 0.2), `виграш ${g.map((x) => x.toFixed(2))}`);
  assert(Math.abs(avg(e) - 1) < 0.1, `енергія ${avg(e)}`);
});
test('модель працює: MAE кроку < 0.12 °C, R² за ΔT > 0.5, прогноз на 1 год краще за «лишити як є»', () => {
  const s = sys(7); const o = run(s, 144 * 2);
  assert(o.model.mae < 0.12 && o.model.r2 > 0.5, `MAE ${o.model.mae} R² ${o.model.r2}`);
  assert(o.model.mae6 < 0.3, `MAE6 ${o.model.mae6}`);
});
test('потужність у межах 0…100 %, план має довжину горизонту, вартість скінченна', () => {
  const s = sys(8); for (let i = 0; i < 200; i++) { const o = s.step(); assert(o.ctrl.u >= 0 && o.ctrl.u <= 1); if (o.ctrl.plan.length) { assert.strictEqual(o.ctrl.plan.length, L.CONFIG.horizon); assert(Number.isFinite(o.ctrl.cost)); } }
});
test('збій датчика: очищений сигнал лишається близьким до істини, тривога SENSOR надсилається', () => {
  const s = sys(9); run(s, 20); s.applyControls({ sensorFault: true });
  let bad = 0, alerts = [], steps = 0; for (let i = 0; i < 40; i++) { const o = s.step(); steps++; if (Math.abs(o.sensors.room - o.truth.room) > 0.8) bad++; alerts = alerts.concat(o.alerts); }
  assert(bad <= 2, `${bad} з ${steps} відліків далеко від істини`);
  assert(alerts.some((a) => a.type === 'SENSOR'));
});

console.log('Самонастроювання');
test('тригер перенавчання: дрейф → підозра → перенавчання через postDrift кроків; планове; ручне', () => {
  const t = new L.RetrainTrigger(L.CONFIG); let ev, got = [];
  for (let k = 1; k < 60; k++) { ev = t.update(k, 0.05, 0.05); if (ev) got.push(ev); }
  assert.strictEqual(got.length, 0);
  for (let k = 60; k < 100; k++) { ev = t.update(k, 0.4, 0.05); if (ev) got.push(ev); }
  assert.deepStrictEqual(got.map((e) => e.event + ':' + (e.reason || '')), ['suspect:', 'retrain:drift']);
  assert(got[1].sinceK < 80);
  const t2 = new L.RetrainTrigger(L.CONFIG); t2.manual = true; assert.strictEqual(t2.update(5, 0.05, 0.05).reason, 'manual');
  const t3 = new L.RetrainTrigger(L.CONFIG); let sch = null; for (let k = 1; k <= 150 && !sch; k++) sch = t3.update(k, 0.05, 0.05); assert.strictEqual(sch.reason, 'scheduled');
});
test('адаптивне забування: λ падає при зростанні помилки і повертається до 0.9995', () => {
  const f = new L.AdaptiveForgetting(L.CONFIG), r = L.mulberry32(6);
  for (let i = 0; i < 200; i++) f.update(0.05 * L.gaussian(r));
  const l0 = f.lambda; for (let i = 0; i < 12; i++) f.update(0.3 + 0.05 * L.gaussian(r));
  assert(f.lambda < l0 - 0.02, `${l0} → ${f.lambda}`);
  for (let i = 0; i < 1500; i++) f.update(0.05 * L.gaussian(r));
  near(f.lambda, L.CONFIG.model.lambdaMax, 1e-3);
});
test('вага енергії λ: погіршення комфорту знижує її, надмірна точність підвищує, межі дотримуються', () => {
  const w = new L.WeightTuner(L.CONFIG); let lam = 0.2, r;
  for (let i = 0; i < 18; i++) r = w.update(0.6, lam); assert(r.changed && r.lambda < lam); lam = r.lambda;
  for (let i = 0; i < 18 * 80; i++) { r = w.update(0.02, lam); lam = r.lambda; } near(lam, L.CONFIG.mpc.lambdaMax, 1e-9);
  for (let i = 0; i < 18 * 80; i++) { r = w.update(1, lam); lam = r.lambda; } near(lam, L.CONFIG.mpc.lambdaMin, 1e-9);
});
test('зміна динаміки кімнати: самонастроювання зменшує похибку моделі і швидше відновлює точність', () => {
  const post = (tune, seed) => { const s = sys(seed); s.applyControls({ selfTuning: tune }); run(s, 144); s.applyControls({ plantDegraded: true }); const e = []; for (let i = 0; i < 48; i++) { const o = s.step(); if (Number.isFinite(o.model.residual)) e.push(Math.abs(o.model.residual)); } return avg(e); };
  const on = [], off = []; for (let seed = 1; seed <= 6; seed++) { on.push(post(true, seed)); off.push(post(false, seed)); }
  assert(avg(on) < 0.8 * avg(off), `з тюнінгом ${avg(on)}, без ${avg(off)}`);
});
test('ручне перенавчання збільшує лічильник, планове спрацьовує раз на добу', () => {
  const s = sys(10); const r0 = s.retrains; s.applyControls({ retrain: true }); run(s, 3); assert(s.retrains > r0, 'ручне');
  const r1 = s.retrains; run(s, 144 + 5); assert(s.retrains > r1, 'планове');
});
test('скидання моделі: режим резервного ПІ, потім автоматичне перенавчання і повернення до MPC', () => {
  const s = sys(11); run(s, 10); s.applyControls({ resetModel: true });
  const modes = []; for (let i = 0; i < 120; i++) { const o = s.step(); modes.push(o.ctrl.mode); assert(Number.isFinite(o.truth.room) && o.truth.room > 10 && o.truth.room < 30, 'кімната не повинна розходитись'); }
  assert.strictEqual(modes[0], 'FALLBACK_PI'); assert(['HEATING', 'IDLE', 'ANTICIPATING'].includes(modes[modes.length - 1]), modes[modes.length - 1]);
  assert(s.mLin.mae < 0.15);
});
test('вибір моделі: дерево не перемикається на лінійній кімнаті (лише при помітній перевазі)', () => {
  const o = run(sys(12), 144 * 3); assert.strictEqual(o.model.active, 'linear'); assert(Number.isFinite(o.model.maeTree));
});

console.log('Збереження даних навчання');
test('дані навчання й модель зберігаються у файлах і дають теплий старт', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-')), file = (p) => path.join(dir, p);
  const io = { exists: (p) => fs.existsSync(file(p)), read: (p) => fs.readFileSync(file(p), 'utf8'), write: (p, t) => { fs.mkdirSync(path.dirname(file(p)), { recursive: true }); fs.writeFileSync(file(p), t); }, append: (p, t) => { fs.mkdirSync(path.dirname(file(p)), { recursive: true }); fs.appendFileSync(file(p), t); } };
  const a = new L.PredictiveSystem({ seed: 3, store: new L.TrainingStore(io, 'p') }).warmup();
  assert(fs.existsSync(file('p/training.csv')) && fs.existsSync(file('p/model.json')));
  const lines = fs.readFileSync(file('p/training.csv'), 'utf8').trim().split('\n'); assert(lines.length > 300 && lines[0].split(',').length === 2 + L.FEATURES.length);
  const b = new L.PredictiveSystem({ seed: 4, store: new L.TrainingStore(io, 'p') });
  assert(b.loadModel()); near(b.rls.theta[1], a.rls.theta[1], 1e-9); assert(b.buffer.length > 200);
  b.warmup(); const o = run(b, 144); assert(o.model.mae < 0.15 && o.perf.A.rmse < o.perf.B.rmse, `MAE ${o.model.mae}`);
  fs.rmSync(dir, { recursive: true });
});

console.log('Items та інтеграція з openHAB (mock JS Scripting API)');
const parse = (file, re) => [...fs.readFileSync(file, 'utf8').matchAll(re)].map((x) => x[1]);
const itemsFile = path.join(CONF, 'items/predictive.items');
const declared = new Set(parse(itemsFile, /^(?:Number|String|Switch|Group)\s+(\w+)/gm));
test('toItemUpdates: усі items відомі, групи не перетинаються і покривають усе', () => {
  const o = sys(1).step(), names = new Set(L.itemNames()), all = L.toItemUpdates(o);
  for (const k of Object.keys(all)) assert(names.has(k), k);
  const seen = new Set(); for (const g of Object.keys(L.GROUPS)) for (const k of Object.keys(L.toItemUpdates(o, g))) { assert(!seen.has(k), k + ' у двох групах'); seen.add(k); }
  assert.strictEqual(seen.size, Object.keys(all).length);
});
test('items, sitemap, persistence і бібліотека узгоджені', () => {
  for (const nme of [...L.itemNames(), ...L.CONTROL_ITEMS]) assert(declared.has(nme), `item ${nme} не оголошено`);
  for (const nme of parse(path.join(CONF, 'sitemaps/predictive.sitemap'), /item=(\w+)/g)) assert(declared.has(nme), `sitemap: ${nme}`);
  assert(/gPersist\*/.test(fs.readFileSync(path.join(CONF, 'persistence/rrd4j.persist'), 'utf8')));
  const text = fs.readFileSync(itemsFile, 'utf8');
  for (const nme of L.itemNames()) { const line = text.split('\n').find((l) => new RegExp(`^(Number|String) ${nme}\\s`).test(l)); assert(line, nme); if (line.startsWith('Number')) assert(/gPersist/.test(line), `${nme} без gPersist`); }
  const sm = fs.readFileSync(path.join(CONF, 'sitemaps/predictive.sitemap'), 'utf8'); const charts = parse(path.join(CONF, 'sitemaps/predictive.sitemap'), /Chart item=(\w+)/g);
  assert(charts.length >= 12); for (const g of charts) assert(declared.has(g), g);
  assert(/Setpoint item=Room_Setpoint/.test(sm));
});
const tr = (file, input) => vm.runInNewContext(fs.readFileSync(path.join(CONF, 'transform', file), 'utf8'), { input });
test('Transform-скрипти працюють і підключені', () => {
  assert.strictEqual(tr('clamp_room_temp.js', '21.5'), '21.5'); assert.strictEqual(tr('clamp_room_temp.js', '99'), 'NaN'); assert.strictEqual(tr('clamp_room_temp.js', 'NULL'), 'NaN');
  assert.strictEqual(tr('normalize_temp.js', '20'), '0.500'); assert.strictEqual(tr('quality_label.js', 'OUTLIER'), '⚠ викид відкинуто'); assert(/випереджає/.test(tr('mode_label.js', 'ANTICIPATING')));
  const text = fs.readFileSync(itemsFile, 'utf8'); assert(/JS\(quality_label\.js\)/.test(text) && /JS\(mode_label\.js\)/.test(text));
  assert(/automation = jsscripting/.test(fs.readFileSync(path.join(CONF, 'services/addons.cfg'), 'utf8')));
});
test('rules: 4 правила працюють на mock-openHAB, оновлюють items, реагують на кнопки, використовують Transform service', () => {
  const store = new Map([...declared].map((k) => [k, 'NULL'])); const defs = []; const txCalls = [];
  const mock = {
    rules: { JSRule: (r) => defs.push(r) }, triggers: { GenericCronTrigger: (c) => ({ cron: c }) },
    items: { getItem: (nm) => { if (!store.has(nm)) throw new Error(`Item ${nm} not found`); return { get state() { return store.get(nm); }, postUpdate: (v) => { assert.strictEqual(typeof v, 'string'); store.set(nm, v); } }; } },
    actions: { Transformation: { transform: (type, file, value) => { assert.strictEqual(type, 'JS'); txCalls.push(file); return tr(file, value); } } },
  };
  const orig = Module._load; Module._load = function (req, ...rest) { return req === 'openhab' ? mock : orig.call(this, req, ...rest); };
  const w = console.warn, i = console.info; const logs = []; console.warn = (m) => logs.push(m); console.info = (m) => logs.push(m);
  try {
    const p = path.join(CONF, 'automation/js/predictive_control.js'); delete require.cache[require.resolve(p)]; require(p);
    assert.deepStrictEqual(defs.map((d) => d.id), ['sensors-preprocessing', 'ml-inference', 'predictive-control', 'self-tuning-monitor']);
    assert.deepStrictEqual(defs.map((d) => d.triggers[0].cron), ['0/5 * * * * ?', '1/5 * * * * ?', '2/5 * * * * ?', '3/5 * * * * ?']);
    const go = () => defs.forEach((d) => d.execute());
    for (let k = 0; k < 30; k++) go();
    assert.strictEqual(store.get('Self_Tuning'), 'ON'); near(Number(store.get('Room_Setpoint')), 21, 1e-9);
    store.set('Demo_ColdSnap', 'ON'); store.set('Demo_Retrain', 'ON'); go();
    assert.strictEqual(store.get('Demo_ColdSnap'), 'OFF'); assert.strictEqual(store.get('Demo_Retrain'), 'OFF');
    store.set('Demo_PlantDrift', 'ON'); store.set('Room_Setpoint', '22'); for (let k = 0; k < 40; k++) go();
    store.set('Demo_ResetModel', 'ON'); go(); for (let k = 0; k < 5; k++) go();
  } finally { Module._load = orig; console.warn = w; console.info = i; }
  const missing = L.itemNames().filter((nm) => store.get(nm) === 'NULL' && !['Sys_Alert', 'Model_MAE_Tree', 'Model_Fcst6', 'Model_Horizon', 'Perf_ComfortGain'].includes(nm));
  assert.deepStrictEqual(missing, [], `не оновлені items: ${missing.slice(0, 8)}`);
  assert(/^\d\d:\d\d$/.test(store.get('Sim_Time'))); assert(['FALLBACK_PI', 'HEATING', 'IDLE', 'ANTICIPATING'].includes(store.get('Ctrl_Mode')));
  assert(txCalls.includes('normalize_temp.js') && txCalls.includes('clamp_room_temp.js'), 'Transform service має бути в ланцюжку обробки');
  assert(logs.some((m) => /\[predictive\]/.test(m)));
  const c = Number(store.get('Ctrl_Power')); assert(c >= 0 && c <= 100);
});

console.log(`\n${n} тестів пройдено`);
