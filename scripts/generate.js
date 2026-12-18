'use strict';
// Генерує items, sitemap, persistence, services і transform-скрипти. Запуск: node scripts/generate.js
const fs = require('fs');
const path = require('path');
const L = require('../openhab/conf/automation/js/node_modules/predictive-control');
const conf = path.join(__dirname, '../openhab/conf');
const w = (f, t) => fs.writeFileSync(path.join(conf, f), t);

const charts = {
  gChart_Temp: 'Температура: вимір, уставка, ПІ-базова', gChart_Power: 'Потужність обігріву', gChart_Forecast: 'Прогноз на 1 год проти факту',
  gChart_Raw: 'Сирий і очищений сигнал', gChart_Err: 'Похибка моделі', gChart_Train: 'Навчальні дані: ΔT факт і прогноз',
  gChart_Forget: 'Коефіцієнт забування RLS', gChart_Weight: 'Вага енергії λ в MPC', gChart_K: 'Адаптивний поріг викидів k',
  gChart_Energy: 'Енергія, кВт·год', gChart_Comfort: 'Помилка комфорту RMSE',
};
// name: [тип, підпис, іконка, групи]
const spec = {
  Room_Setpoint: ['Number', 'Уставка комфорту [%.1f °C]', 'temperature', ['gPersist']],
  Demo_ColdSnap: ['Switch', 'Демо: холодний фронт', 'switch', []], Demo_WindowOpen: ['Switch', 'Демо: відчинене вікно', 'switch', []],
  Demo_SensorFault: ['Switch', 'Демо: збій датчика (викиди)', 'switch', []], Demo_PlantDrift: ['Switch', 'Демо: змінилась динаміка кімнати', 'switch', []],
  Demo_Retrain: ['Switch', 'Перенавчити модель', 'switch', []], Demo_ResetModel: ['Switch', 'Скинути модель', 'switch', []],
  Self_Tuning: ['Switch', 'Самонастроювання', 'switch', ['gPersist']], Perf_Reset: ['Switch', 'Скинути статистику', 'switch', []],
  Sim_Time: ['String', 'Симульований час [%s]', 'time', []],
  Room_Temp_Raw: ['Number', 'Сирий датчик [%.2f °C]', 'temperature', ['gPersist', 'gChart_Raw']],
  Room_Temp: ['Number', 'Температура, очищена [%.2f °C]', 'temperature', ['gPersist', 'gChart_Temp', 'gChart_Forecast', 'gChart_Raw']],
  Room_Temp_True: ['Number', 'Температура, істина симулятора [%.2f °C]', 'temperature', ['gPersist']],
  Outdoor_Temp: ['Number', 'Надворі [%.1f °C]', 'temperature', ['gPersist']],
  Solar_Level: ['Number', 'Сонячне освітлення [%d %%]', 'sun', ['gPersist']], Occupancy: ['Number', 'Присутність [%d]', 'motion', ['gPersist']],
  Pre_Quality: ['String', 'Якість відліку [JS(quality_label.js):%s]', 'alarm', []],
  Pre_OutlierK: ['Number', 'Поріг викидів k·σ [%.2f]', 'line', ['gPersist', 'gChart_K']],
  Pre_BadRate: ['Number', 'Відкинуто відліків, останні 200 [%.1f %%]', 'line', ['gPersist']],
  Pre_BadCount: ['Number', 'Відкинуто відліків усього [%d]', 'line', ['gPersist']],
  Pre_TempNorm: ['Number', 'Нормалізована температура 0…1 [%.3f]', 'line', ['gPersist']],
  Feat_Rate: ['Number', 'Ознака: швидкість зміни [%.2f °C/год]', 'line', ['gPersist']],
  Feat_Mean6: ['Number', 'Ознака: середнє за 1 год [%.2f °C]', 'line', ['gPersist']],
  Feat_Delta: ['Number', 'Ознака: T_кімн − T_надвір [%.1f °C]', 'line', ['gPersist']],
  Model_Pred1: ['Number', 'Прогноз T на наступний крок [%.2f °C]', 'line', ['gPersist']],
  Model_Fcst6: ['Number', 'Прогноз, зроблений 1 год тому [%.2f °C]', 'line', ['gPersist', 'gChart_Forecast']],
  Model_Horizon: ['Number', 'Прогноз T через 2 год за планом [%.2f °C]', 'line', ['gPersist']],
  Model_Residual: ['Number', 'Залишок моделі ΔT [%.3f °C]', 'line', ['gPersist']],
  Model_MAE: ['Number', 'MAE (1 крок), ковзне [%.3f °C]', 'chart', ['gPersist', 'gChart_Err']],
  Model_RMSE: ['Number', 'RMSE (1 крок) [%.3f °C]', 'chart', ['gPersist']],
  Model_R2: ['Number', 'R² за ΔT [%.3f]', 'chart', ['gPersist']],
  Model_MAE6: ['Number', 'MAE прогнозу на 1 год [%.3f °C]', 'chart', ['gPersist', 'gChart_Err']],
  Model_MAE_Tree: ['Number', 'MAE дерева регресії [%.3f °C]', 'chart', ['gPersist', 'gChart_Err']],
  Model_Active: ['String', 'Активна модель [%s]', 'line', []], Model_Samples: ['Number', 'Зразків у буфері навчання [%d]', 'line', ['gPersist']],
  Model_Retrains: ['Number', 'Перенавчань [%d]', 'line', ['gPersist']], Model_LastRetrain: ['String', 'Останнє перенавчання [%s]', 'time', []],
  Train_Target: ['Number', 'Навчальний зразок: ΔT факт [%.3f]', 'line', ['gPersist', 'gChart_Train']],
  Train_Pred: ['Number', 'Навчальний зразок: ΔT прогноз [%.3f]', 'line', ['gPersist', 'gChart_Train']],
  Setpoint_Eff: ['Number', 'Уставка за графіком [%.1f °C]', 'temperature', ['gPersist', 'gChart_Temp']],
  Ctrl_Power: ['Number', 'Потужність, предиктивний [%d %%]', 'heating', ['gPersist', 'gChart_Power']],
  Ctrl_Mode: ['String', 'Режим регулятора [JS(mode_label.js):%s]', 'heating', []],
  Ctrl_Plan: ['String', 'План потужності на 2 год, % [%s]', 'line', []], Ctrl_Cost: ['Number', 'Вартість плану J [%.2f]', 'line', ['gPersist']],
  Base_Temp: ['Number', 'Температура, ПІ-базова [%.2f °C]', 'temperature', ['gPersist', 'gChart_Temp']],
  Base_Power: ['Number', 'Потужність, ПІ-базова [%d %%]', 'heating', ['gPersist', 'gChart_Power']],
  Tune_Forgetting: ['Number', 'Коефіцієнт забування λf [%.4f]', 'line', ['gPersist', 'gChart_Forget']],
  Tune_LearnRate: ['Number', 'Швидкість навчання 1−λf [%.2f %%]', 'line', ['gPersist']],
  Tune_Lambda: ['Number', 'Вага енергії λ [%.3f]', 'line', ['gPersist', 'gChart_Weight']],
  Perf_RMSE_Pred: ['Number', 'Комфорт RMSE, предиктивний [%.2f °C]', 'chart', ['gPersist', 'gChart_Comfort']],
  Perf_RMSE_Base: ['Number', 'Комфорт RMSE, ПІ-базова [%.2f °C]', 'chart', ['gPersist', 'gChart_Comfort']],
  Perf_Disc_Pred: ['Number', 'Годин дискомфорту, предиктивний [%.1f год]', 'chart', ['gPersist']],
  Perf_Disc_Base: ['Number', 'Годин дискомфорту, ПІ-базова [%.1f год]', 'chart', ['gPersist']],
  Perf_kWh_Pred: ['Number', 'Енергія, предиктивний [%.1f кВт·год]', 'energy', ['gPersist', 'gChart_Energy']],
  Perf_kWh_Base: ['Number', 'Енергія, ПІ-базова [%.1f кВт·год]', 'energy', ['gPersist', 'gChart_Energy']],
  Perf_Savings: ['Number', 'Економія енергії проти ПІ [%.1f %%]', 'energy', ['gPersist']],
  Perf_ComfortGain: ['Number', 'Краща точність проти ПІ [%d %%]', 'chart', ['gPersist']],
  Sys_Alert: ['String', 'Остання тривога [%s]', 'alarm', []], Sys_AlertCount: ['Number', 'Тривог за сесію [%d]', 'alarm', ['gPersist']],
};
L.FEATURES.forEach((n, i) => { spec[`Model_W${i}`] = ['Number', `Вага ознаки «${n}» [%.4f]`, 'line', ['gPersist']]; });

let it = '// Згенеровано scripts/generate.js. Не редагуйте вручну.\nGroup gPersist "Items для rrd4j"\n';
for (const [g, label] of Object.entries(charts)) it += `Group ${g} "${label}"\n`;
it += '\n';
const all = [...L.CONTROL_ITEMS, ...L.itemNames()];
for (const name of all) {
  const s = spec[name]; if (!s) throw new Error('немає опису item ' + name);
  const g = s[3].length ? ` (${s[3].join(', ')})` : '';
  it += `${s[0]} ${name} "${s[1]}" <${s[2]}>${g}\n`;
}
w('items/predictive.items', it);

// ---------------------------------------------------------------- sitemap
const chart = (g, p = 'h') => `Chart item=${g} period=${p} refresh=30000 legend=true`;
const T = (n, extra = '') => `Text item=${n}${extra ? ' ' + extra : ''}`;
const sm = `sitemap predictive label="Predictive Control System" {
    Frame label="Керування і сценарії" {
        ${T('Sim_Time')}
        Setpoint item=Room_Setpoint minValue=16 maxValue=24 step=0.5
        Switch item=Demo_ColdSnap mappings=[ON="Холодний фронт"]
        Switch item=Demo_WindowOpen mappings=[ON="Відчинити вікно"]
        Switch item=Demo_SensorFault mappings=[ON="Збій датчика"]
        Switch item=Demo_PlantDrift
        Switch item=Demo_Retrain mappings=[ON="Перенавчити"]
        Switch item=Demo_ResetModel mappings=[ON="Скинути модель"]
        Switch item=Self_Tuning
        Switch item=Perf_Reset mappings=[ON="Скинути статистику"]
    }
    Frame label="Поточний стан" {
        ${T('Room_Temp')}
        ${T('Setpoint_Eff')}
        ${T('Ctrl_Power')}
        ${T('Ctrl_Mode', 'valuecolor=[Ctrl_Mode=="ANTICIPATING"="blue",Ctrl_Mode=="FALLBACK_PI"="orange",Ctrl_Mode=="HEATING"="red",Ctrl_Mode=="IDLE"="gray"]')}
        ${T('Model_Pred1')}
        ${T('Sys_Alert')}
        ${T('Sys_AlertCount')}
    }
    Frame label="Порівняння: предиктивний регулятор і реактивний ПІ" {
        ${T('Perf_RMSE_Pred')}
        ${T('Perf_RMSE_Base')}
        ${T('Perf_ComfortGain')}
        ${T('Perf_Disc_Pred')}
        ${T('Perf_Disc_Base')}
        ${T('Perf_kWh_Pred')}
        ${T('Perf_kWh_Base')}
        ${T('Perf_Savings')}
    }
    Frame label="Дашборди" {
        Text label="Предиктивне керування" icon="heating" {
            Frame label="Рішення" {
                ${T('Ctrl_Mode')}
                ${T('Ctrl_Power')}
                ${T('Ctrl_Plan')}
                ${T('Ctrl_Cost')}
                ${T('Model_Horizon')}
                ${T('Tune_Lambda')}
            }
            Frame label="Графіки" {
                ${chart('gChart_Temp')}
                ${chart('gChart_Power')}
                ${chart('gChart_Temp', '4h')}
            }
        }
        Text label="Попередня обробка" icon="line" {
            Frame label="Очищення на edge" {
                ${T('Room_Temp_Raw')}
                ${T('Room_Temp')}
                ${T('Pre_Quality')}
                ${T('Pre_OutlierK')}
                ${T('Pre_BadRate')}
                ${T('Pre_BadCount')}
            }
            Frame label="Нормалізація і ознаки" {
                ${T('Pre_TempNorm')}
                ${T('Feat_Rate')}
                ${T('Feat_Mean6')}
                ${T('Feat_Delta')}
                ${T('Outdoor_Temp')}
                ${T('Solar_Level')}
                ${T('Occupancy')}
            }
            Frame label="Графіки" {
                ${chart('gChart_Raw')}
            }
        }
        Text label="ML-модель (локальний висновок)" icon="chart" {
            Frame label="Метрики" {
                ${T('Model_Active')}
                ${T('Model_MAE')}
                ${T('Model_RMSE')}
                ${T('Model_R2')}
                ${T('Model_MAE6')}
                ${T('Model_MAE_Tree')}
                ${T('Model_Residual')}
                ${T('Model_Pred1')}
                ${T('Model_Fcst6')}
            }
            Frame label="Параметри моделі" {
${L.FEATURES.map((_, i) => `                ${T('Model_W' + i)}`).join('\n')}
            }
            Frame label="Графіки" {
                ${chart('gChart_Forecast')}
                ${chart('gChart_Err')}
                ${chart('gChart_Train')}
            }
        }
        Text label="Самонастроювання" icon="settings" {
            Frame label="Параметри, що налаштовуються" {
                ${T('Self_Tuning')}
                ${T('Tune_Forgetting')}
                ${T('Tune_LearnRate')}
                ${T('Pre_OutlierK')}
                ${T('Tune_Lambda')}
            }
            Frame label="Перенавчання" {
                ${T('Model_Retrains')}
                ${T('Model_LastRetrain')}
                ${T('Model_Samples')}
            }
            Frame label="Графіки" {
                ${chart('gChart_Forget')}
                ${chart('gChart_Weight')}
                ${chart('gChart_K')}
            }
        }
        Text label="Продуктивність" icon="energy" {
            Frame label="Порівняння" {
                ${T('Perf_RMSE_Pred')}
                ${T('Perf_RMSE_Base')}
                ${T('Perf_Disc_Pred')}
                ${T('Perf_Disc_Base')}
                ${T('Perf_kWh_Pred')}
                ${T('Perf_kWh_Base')}
                ${T('Perf_Savings')}
            }
            Frame label="Графіки" {
                ${chart('gChart_Comfort')}
                ${chart('gChart_Energy')}
            }
        }
    }
}
`;
w('sitemaps/predictive.sitemap', sm);

// ---------------------------------------------------------------- persistence / services / transform
w('persistence/rrd4j.persist', `Strategies {
    everyMinute : "0 * * * * ?"
}
Items {
    gPersist* : strategy = everyChange, everyMinute, restoreOnStartup
}
`);
w('services/addons.cfg', 'package = minimal\nui = basic\npersistence = rrd4j\nautomation = jsscripting\n');
w('services/runtime.cfg', 'org.openhab.persistence:default=rrd4j\n');
w('transform/clamp_room_temp.js', `// Transform service (preprocessing): фізичний діапазон датчика кімнати 0…45 °C; поза діапазоном — "NaN"
(function (i) {
  var x = parseFloat(String(i).replace(',', '.'));
  if (isNaN(x) || x < 0 || x > 45) return 'NaN';
  return String(x);
})(input)
`);
w('transform/normalize_temp.js', `// Transform service (preprocessing): мін-макс нормалізація температури 10…30 °C -> 0…1
(function (i) {
  var x = parseFloat(String(i).replace(',', '.'));
  if (isNaN(x)) return 'NaN';
  return ((x - 10) / (30 - 10)).toFixed(3);
})(input)
`);
w('transform/quality_label.js', `// Transform service: прапорець якості відліку -> підпис
(function (i) {
  var m = { OK: '✔ нормальний', MISSING: '∅ пропуск, замінено прогнозом', OUT_OF_RANGE: '✖ поза діапазоном', STUCK: '⏸ датчик завис',
    OUTLIER: '⚠ викид відкинуто', SHIFT: '↕ зсув рівня прийнято' };
  return m[String(i).trim()] || String(i);
})(input)
`);
w('transform/mode_label.js', `// Transform service: режим регулятора -> підпис
(function (i) {
  var m = { PREDICTIVE: 'передбачає', ANTICIPATING: '⏩ випереджає (завчасний обігрів)', HEATING: '🔥 обігрів', IDLE: '· очікування',
    FALLBACK_PI: '🛟 резервний ПІ (модель не готова)' };
  return m[String(i).trim()] || String(i);
})(input)
`);
console.log('items:', all.length, 'sitemap lines:', sm.split('\n').length);
