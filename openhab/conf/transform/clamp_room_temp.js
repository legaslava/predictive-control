// Transform service (preprocessing): фізичний діапазон датчика кімнати 0…45 °C; поза діапазоном — "NaN"
(function (i) {
  var x = parseFloat(String(i).replace(',', '.'));
  if (isNaN(x) || x < 0 || x > 45) return 'NaN';
  return String(x);
})(input)
