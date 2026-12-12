(() => {
  const panel = document.querySelector('#report');
  const field = id => panel.querySelector('#record-' + id);
  const width = field('width'), result = field('delta'), explanation = field('text');
  const scores = ['start','base','rich'].map(field);
  const printText = document.createElement('p');
  printText.className = 'nn-print-copy';
  explanation.after(printText);
  const format = number => number > 0 ? '+'+number : String(number).replace('-','−');
  const transfer = [panel.querySelector('#transfer-base'), panel.querySelector('#transfer-rich')];
  let automatic = false;

  function compare() {
    const invalid = scores.some(el => el.validity.badInput || el.value !== '' && !el.validity.valid);
    result.classList.toggle('nn-invalid', invalid);
    if (invalid) {
      result.textContent = 'Для каждого опыта укажи целое число от 0 до 60.';
    } else if (scores.some(el => el.value === '')) {
      const remaining = ['«10 шаблонов»','«40 разных примеров»'].filter((_,i) => scores[i+1].value === '');
      result.textContent = automatic ? 'Запусти ' + remaining.join(' и ') + ', чтобы завершить сравнение.' :
        'Введи три результата, чтобы увидеть разницу.';
    } else {
      const [start,base,rich] = scores.map(el => el.valueAsNumber);
      result.textContent = 'Изменение числа верных ответов после 10 шаблонов — ' + format(base-start) +
        ', после 40 примеров — ' + format(rich-start) + '. Разница между 40 примерами и 10 шаблонами — ' + format(rich-base) + '.';
    }
  }

  function clearScores() {
    for (const el of scores) el.value = '';
    for (const cell of transfer) cell.textContent = 'Опыт ещё не проведён';
    field('transfer').hidden = true;
    panel.querySelector('#transfer-note').textContent = '';
    field('reminder').hidden = !explanation.value.trim();
    field('reminder').textContent = 'Твой текст сохранён с прошлого опыта. Проверь, подходит ли он к новым результатам.';
  }
  function begin(hiddenSize, baseline) {
    clearScores();
    automatic = true;
    width.value = String(hiddenSize);
    width.disabled = true;
    for (const el of scores) el.readOnly = true;
    scores[0].value = baseline;
    field('mode').textContent = 'Здесь автоматически появятся результаты двух опытов из 60. Шаги на своём рисунке не меняют записи. Если сбросить обучение или создать сеть заново, числа очистятся, а твой вывод сохранится.';
    const back = document.createElement('a');
    back.href = '#experiment-card';
    back.textContent = 'К опытам ↑';
    back.addEventListener('click', () => {
      if (document.querySelector('#experience').hidden) document.querySelector('#assembly-next').click();
    });
    field('mode').append(' ', back);
    compare();
  }
  function save(diverse, total, diagonal) {
    scores[diverse ? 2 : 1].value = total;
    transfer[diverse ? 1 : 0].textContent = diagonal + ' из 20';
    field('transfer').hidden = false;
    panel.querySelector('#transfer-note').textContent = scores.every(el => el.value !== '') ?
      'Сравни эти результаты с итогом из 60. Удалось ли сети узнать цифры на новом месте?' :
      'Второе число появится, когда ты проведёшь оставшийся опыт.';
    compare();
  }
  window.ObservationSheet = {begin, save};
  scores.forEach(el => el.addEventListener('input', compare));
  width.addEventListener('change', () => { if (!automatic) { clearScores(); compare(); } });
  explanation.addEventListener('input', () => { field('reminder').hidden = true; });
  panel.querySelector('#print-record').addEventListener('click', () => {
    if (!automatic) {
      const invalid = scores.find(el => !el.validity.valid);
      if (invalid) { invalid.reportValidity(); return; }
    } else if (scores.some(el => !el.value)) {
      result.textContent = 'Перед печатью проведи оба опыта. Вернись к кнопкам обучения выше.';
      panel.querySelector('#record-mode a')?.focus();
      return;
    }
    window.print();
  });
  window.addEventListener('beforeprint',()=> {
    const printing = !panel.closest('[hidden]');
    document.body.classList.toggle('nn-printing',printing);
    if (printing) printText.textContent = explanation.value;
  });
  window.addEventListener('afterprint',()=>document.body.classList.remove('nn-printing'));
  compare();
})();
