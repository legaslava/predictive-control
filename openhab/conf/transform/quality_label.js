// Transform service: прапорець якості відліку -> підпис
(function (i) {
  var m = { OK: '✔ нормальний', MISSING: '∅ пропуск, замінено прогнозом', OUT_OF_RANGE: '✖ поза діапазоном', STUCK: '⏸ датчик завис',
    OUTLIER: '⚠ викид відкинуто', SHIFT: '↕ зсув рівня прийнято' };
  return m[String(i).trim()] || String(i);
})(input)
