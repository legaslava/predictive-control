// Transform service: режим регулятора -> підпис
(function (i) {
  var m = { PREDICTIVE: 'передбачає', ANTICIPATING: '⏩ випереджає (завчасний обігрів)', HEATING: '🔥 обігрів', IDLE: '· очікування',
    FALLBACK_PI: '🛟 резервний ПІ (модель не готова)' };
  return m[String(i).trim()] || String(i);
})(input)
