// Transform service (preprocessing): мін-макс нормалізація температури 10…30 °C -> 0…1
(function (i) {
  var x = parseFloat(String(i).replace(',', '.'));
  if (isNaN(x)) return 'NaN';
  return ((x - 10) / (30 - 10)).toFixed(3);
})(input)
