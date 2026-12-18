'use strict';
// Офлайн-прогін без openHAB: ті самі модулі, що й у правилах. Результати -> docs/results/
const fs = require('fs'), path = require('path');
const L = require('../openhab/conf/automation/js/node_modules/predictive-control');
const out = path.join(__dirname, '../docs/results'); fs.mkdirSync(out, { recursive: true });
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length, sd = (a) => { const m = avg(a); return Math.sqrt(avg(a.map((x) => (x - m) ** 2))); };
const mk = (seed) => new L.PredictiveSystem({ seed }).warmup();
const run = (s, n, f) => { let o; for (let i = 0; i < n; i++) { o = s.step(); if (f) f(o, i); } return o; };
const S = 10, DAYS = 4, R = { meta: { seeds: S, days: DAYS } };

// 1. Предиктивний (A) проти реактивного ПІ (B), однакові збурення
const g = [], rA = [], rB = [], eA = [], eB = [], mae = [], r2 = [], m6 = [];
for (let seed = 1; seed <= S; seed++) { const o = run(mk(seed), 144 * DAYS); rA.push(o.perf.A.rmse); rB.push(o.perf.B.rmse); eA.push(o.perf.A.kwh); eB.push(o.perf.B.kwh); g.push(1 - o.perf.A.rmse / o.perf.B.rmse); mae.push(o.model.mae); r2.push(o.model.r2); m6.push(o.model.mae6); }
R.compare = { rmseA: avg(rA), rmseB: avg(rB), kwhA: avg(eA), kwhB: avg(eB), wins: g.filter((x) => x > 0).length, gain: avg(g), gainSd: sd(g), mae: avg(mae), r2: avg(r2), mae6: avg(m6) };

// 2. Дрейф динаміки кімнати: самонастроювання увімк./вимк.
const post = (tune, seed) => { const s = mk(seed); s.applyControls({ selfTuning: tune }); run(s, 144); s.applyControls({ plantDegraded: true }); const e = [], c = []; let rt = 0; run(s, 144, (o, i) => { if (Number.isFinite(o.model.residual) && i < 48) e.push(Math.abs(o.model.residual)); if (o.hour >= 7 && o.hour <= 22) c.push((o.truth.room - o.ctrl.sp) ** 2); rt = s.retrains; }); return { mae: avg(e), rmse: Math.sqrt(avg(c)), retrains: rt }; };
const on = [], off = []; for (let seed = 1; seed <= S; seed++) { on.push(post(true, seed)); off.push(post(false, seed)); }
R.drift = { maeOn: avg(on.map((x) => x.mae)), maeOff: avg(off.map((x) => x.mae)), rmseOn: avg(on.map((x) => x.rmse)), rmseOff: avg(off.map((x) => x.rmse)), wins: on.filter((x, i) => x.rmse < off[i].rmse).length };

// 3. Збій датчика
const fl = []; for (let seed = 1; seed <= S; seed++) { const s = mk(seed); run(s, 30); s.applyControls({ sensorFault: true }); let raw = 0, cl = 0, n = 0; run(s, 40, (o) => { raw += Math.abs(o.sensors.rawRoom - o.truth.room) || 0; cl += Math.abs(o.sensors.room - o.truth.room); n++; }); fl.push({ raw: raw / n, clean: cl / n }); }
R.sensor = { rawErr: avg(fl.map((x) => x.raw)), cleanErr: avg(fl.map((x) => x.clean)) };

// 4. Скидання моделі: час до повернення до MPC
const back = []; for (let seed = 1; seed <= S; seed++) { const s = mk(seed); run(s, 10); s.applyControls({ resetModel: true }); let k = 0; run(s, 200, (o, i) => { if (!k && o.ctrl.mode !== 'FALLBACK_PI') k = i; }); back.push(k); }
R.reset = { stepsToMpc: avg(back), minutes: avg(back) * 10 };

// 5. Часовий ряд для графіків (seed 7, зима, холодний фронт, відкрите вікно, дрейф)
const s = mk(7), series = [], marks = {};
const sc = [[144 * 2 + 60, 'coldSnap'], [144 * 3 + 40, 'drift']];
run(s, 144 * 3, (o) => series.push(pick(o, s)));
function pick(o, s) { return { t: o.k / 144, hour: o.hour, raw: o.sensors.rawRoom, clean: o.sensors.room, flag: o.sensors.flag, truthA: o.truth.room, truthB: o.truth.base, sp: o.ctrl.sp, u: o.ctrl.u, uB: o.ctrl.baseU, mode: o.ctrl.mode, pred: o.model.pred1, f6: o.model.fcast6, res: o.model.residual, lam: o.model.lambda, w: o.ctrl.lambda, tOut: o.sensors.outdoor, kw: o.sensors.k !== undefined ? 0 : 0, k: o.pre.k, mae: o.model.mae, retr: o.model.retrains }; }
s.applyControls({ coldSnap: true }); run(s, 40, (o) => series.push(pick(o, s))); marks.cold = series[144 * 3].t;
s.applyControls({ sensorFault: true }); run(s, 30, (o) => series.push(pick(o, s))); marks.fault = series[144 * 3 + 40].t;
s.applyControls({ plantDegraded: true }); run(s, 100, (o) => series.push(pick(o, s))); marks.drift = series[144 * 3 + 70].t;
R.series = series; R.marks = marks;
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(R));

const f = (x, d = 3) => x.toFixed(d), c = R.compare, d = R.drift;
const md = `# Результати офлайн-прогону (${S} seed × ${DAYS} діб, ≈120× швидше за реальний час)

Згенеровано \`node scripts/run-offline.js\`. Кімната A (предиктивне керування) і кімната B (реактивний ПІ) отримують однакові збурення.

| Показник | Предиктивний (A) | Реактивний ПІ (B) |
|---|---|---|
| RMSE температури вдень, °C | **${f(c.rmseA)}** | ${f(c.rmseB)} |
| Енергія за ${DAYS} діб, кВт·год | ${f(c.kwhA, 1)} | ${f(c.kwhB, 1)} |
| Seed, де A точніший | **${c.wins} / ${S}** | |
| Середній виграш за RMSE | ${f(c.gain * 100, 0)} % (±${f(c.gainSd * 100, 0)}) | |

## Якість моделі (лінійна RLS)
| MAE кроку, °C | R² (за ΔT) | MAE прогнозу на 1 год, °C |
|---|---|---|
| ${f(c.mae)} | ${f(c.r2, 2)} | ${f(c.mae6)} |

## Самонастроювання при зміні динаміки кімнати (стала часу ×1.5, нагрівач слабший)
| | Самонастроювання ВКЛ | ВИКЛ |
|---|---|---|
| MAE моделі перші 8 год, °C/крок | **${f(d.maeOn)}** | ${f(d.maeOff)} |
| RMSE температури наступної доби, °C | **${f(d.rmseOn)}** | ${f(d.rmseOff)} |
| Seed, де ВКЛ краще за RMSE | ${d.wins} / ${S} | |

## Збій датчика (спайки, пропуски, залипання, 40 кроків)
Середня похибка сигналу: сирий ${f(R.sensor.rawErr, 2)} °C → після очищення ${f(R.sensor.cleanErr, 2)} °C.

## Скидання моделі
Регулятор працює у резервному режимі ПІ, до MPC повертається в середньому через ${f(R.reset.stepsToMpc, 0)} кроків (${f(R.reset.minutes, 0)} хв симуляції).

## Чесні висновки
- Виграш — у **комфорті** (завчасний обігрів перед ранковою зміною уставки). **Енергія практично однакова**, економії відносно ПІ немає.
- ПІ-база не вміє «оптимальний старт» — це головна причина виграшу за комфортом.
- Тригер перенавчання за дрейфом спрацьовує рідко; основну адаптацію робить адаптивний коефіцієнт забування.
- Це симуляція, а не реальна будівля.
`;
fs.writeFileSync(path.join(out, 'RESULTS.md'), md); console.log(md);
