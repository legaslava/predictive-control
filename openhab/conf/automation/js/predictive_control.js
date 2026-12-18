'use strict';
/*
 * Predictive Control System — правила openHAB (JS Scripting).
 * Усі правила в одному файлі, бо діляться станом системи (кожен скрипт у openHAB має власний контекст).
 *
 *   1. sensors-preprocessing  (cron 0/5)  крок симуляції, очищення сигналів, нормалізація (Transform service), ознаки
 *   2. ml-inference           (cron 1/5)  локальний висновок: прогноз, метрики моделі, навчальні зразки
 *   3. predictive-control     (cron 2/5)  план потужності на 2 год, режим, порівняння з ПІ
 *   4. self-tuning-monitor    (cron 3/5)  параметри самонастроювання, продуктивність, тривоги
 *
 * Алгоритми: node_modules/predictive-control/*.js (покриті тестами в test/).
 * Дані навчання і стан моделі зберігаються у файлах /openhab/userdata/predictive/ (переживають перезапуск).
 */
const { rules, triggers, items, actions } = require('openhab');
const lib = require('predictive-control');

// ---- файловий ввод/вивід через Java NIO (якщо недоступний — дані лише в пам'яті)
function javaIO() {
  const Files = Java.type('java.nio.file.Files'), Paths = Java.type('java.nio.file.Paths'), Opt = Java.type('java.nio.file.StandardOpenOption');
  const JStr = Java.type('java.lang.String'), UTF8 = Java.type('java.nio.charset.StandardCharsets').UTF_8;
  const path = (p) => Paths.get(p);
  const mk = (p) => Files.createDirectories(path(p).getParent());
  return {
    exists: (p) => Files.exists(path(p)),
    read: (p) => String(new JStr(Files.readAllBytes(path(p)), UTF8)),
    write: (p, t) => { mk(p); Files.write(path(p), new JStr(t).getBytes(UTF8)); },
    append: (p, t) => { mk(p); Files.write(path(p), new JStr(t).getBytes(UTF8), Opt.CREATE, Opt.APPEND); },
  };
}
let io;
try { io = javaIO(); } catch (e) { console.warn(`[predictive] файловий ввод/вивід недоступний (${e}), дані навчання лише в пам'яті`); io = new lib.MemoryIO(); }
const safeIO = {
  exists: (p) => { try { return io.exists(p); } catch (e) { return false; } },
  read: (p) => io.read(p),
  write: (p, t) => { try { io.write(p, t); } catch (e) { console.warn(`[predictive] запис ${p}: ${e}`); } },
  append: (p, t) => { try { io.append(p, t); } catch (e) { /* не критично */ } },
};
const store = new lib.TrainingStore(safeIO, '/openhab/userdata/predictive');
const system = new lib.PredictiveSystem({ seed: Math.floor(Math.random() * 1e9), store });
const warm = system.loadModel();
system.warmup();
console.info(`[predictive] запущено (${warm ? 'теплий старт з збереженої моделі' : 'навчання з нуля'}), перенавчань: ${system.retrains}`);
let latest = system.step();
let alertQueue = [];

const state = (name) => { try { return String(items.getItem(name).state); } catch (e) { return 'NULL'; } };
const post = (name, value) => { try { items.getItem(name).postUpdate(String(value)); } catch (e) { console.error(`[predictive] немає item ${name}: ${e}`); } };
let txWarned = false;
// Transform service (JS) у ланцюжку попередньої обробки; якщо недоступний — той самий розрахунок у бібліотеці
function tx(file, value, fallback) {
  try { return String(actions.Transformation.transform('JS', file, String(value))); }
  catch (e) { if (!txWarned) { txWarned = true; console.warn(`[predictive] Transform service недоступний (${e}), використано вбудований розрахунок`); } return fallback; }
}
function publish(group) {
  const u = lib.toItemUpdates(latest, group);
  if (group === 'sensors') {
    if (latest.sensors.rawRoom !== null && latest.sensors.rawRoom !== undefined) {
      const g = tx('clamp_room_temp.js', latest.sensors.rawRoom.toFixed(2), u.Room_Temp_Raw);   // фізичний діапазон датчика
      if (g === 'NaN') delete u.Room_Temp_Raw;
    }
    u.Pre_TempNorm = tx('normalize_temp.js', latest.sensors.room.toFixed(2), u.Pre_TempNorm);
  }
  for (const name of Object.keys(u)) post(name, u[name]);
}

rules.JSRule({
  id: 'sensors-preprocessing',
  name: 'Preprocessing: cleaning, outliers, normalization, features',
  description: 'Крок системи: симуляція кімнати, очищення датчиків на edge, нормалізація, ознаки; кнопки керування',
  triggers: [triggers.GenericCronTrigger('0/5 * * * * ?')],
  execute: () => {
    if (state('Room_Setpoint') === 'NULL') post('Room_Setpoint', system.comfort);        // початкові значення елементів керування
    if (state('Self_Tuning') === 'NULL') post('Self_Tuning', 'ON');
    const c = { selfTuning: state('Self_Tuning') !== 'OFF', plantDegraded: state('Demo_PlantDrift') === 'ON' };
    const sp = parseFloat(state('Room_Setpoint')); if (Number.isFinite(sp)) c.setpoint = sp;
    for (const [item, key] of [['Demo_ColdSnap', 'coldSnap'], ['Demo_WindowOpen', 'windowOpen'], ['Demo_SensorFault', 'sensorFault'], ['Demo_Retrain', 'retrain'], ['Demo_ResetModel', 'resetModel'], ['Perf_Reset', 'resetStats']]) {
      if (state(item) === 'ON') { c[key] = true; post(item, 'OFF'); }
    }
    system.applyControls(c);
    latest = system.step();
    alertQueue = alertQueue.concat(latest.alerts);
    publish('sensors');
  },
});

rules.JSRule({
  id: 'ml-inference',
  name: 'ML: local inference, prediction, model metrics',
  description: 'Прогноз температури лінійною регресією (RLS) на edge, метрики MAE / RMSE / R², навчальні зразки',
  triggers: [triggers.GenericCronTrigger('1/5 * * * * ?')],
  execute: () => publish('model'),
});

rules.JSRule({
  id: 'predictive-control',
  name: 'Predictive control: look-ahead optimization',
  description: 'План потужності на 2 год (MPC), завчасні дії, порівняння з ПІ-регулятором',
  triggers: [triggers.GenericCronTrigger('2/5 * * * * ?')],
  execute: () => publish('control'),
});

rules.JSRule({
  id: 'self-tuning-monitor',
  name: 'Self-tuning, performance monitoring, alerts',
  description: 'Адаптивні параметри (забування, поріг викидів, вага енергії), продуктивність, журнал тривог',
  triggers: [triggers.GenericCronTrigger('3/5 * * * * ?')],
  execute: () => {
    for (const a of alertQueue) (a.severity === 'INFO' ? console.info : console.warn)(`[predictive] ${a.text}`);
    alertQueue = [];
    publish('tuning'); publish('perf');
  },
});
