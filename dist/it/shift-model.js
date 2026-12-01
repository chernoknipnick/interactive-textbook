const loadControl = document.getElementById("ticket-load");
function showLoad() {
  const count = Number(loadControl.value);
  const minutes = count * 15;
  const balance = 240 - minutes;
  const message = balance < 0 ? `Не хватает ${-balance} мин.` :
    balance > 0 ? `Запас ${balance} мин.` : "Смена заполнена ровно.";
  document.getElementById("shift-result").textContent =
    `Количество: ${count}. ${count} × 15 мин = ${minutes} мин. ${message}`;
  document.getElementById("shift-meter").value = minutes;
}
loadControl.labels[0].hidden = false;
loadControl.addEventListener("input", showLoad);
showLoad();

