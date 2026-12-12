(() => {
  const panel = document.querySelector('#report');
  const scores = ['start','base','rich'].map(id => panel.querySelector('#record-'+id));
  const result = panel.querySelector('#record-delta');
  const explanation = panel.querySelector('#record-text');
  const printText = document.createElement('p');
  printText.className = 'nn-print-copy';
  explanation.after(printText);
  const format = number => number > 0 ? '+'+number : String(number).replace('-','−');
  function compare() {
    const invalid = scores.some(el => el.validity.badInput || el.value !== '' && !el.validity.valid);
    result.classList.toggle('nn-invalid', invalid);
    if (invalid) {
      result.textContent = 'Для каждого опыта укажи целое число от 0 до 60.';
    } else if (scores.some(el => el.value === '')) {
      result.textContent = 'Введи три результата, чтобы увидеть разницу.';
    } else {
      const [start,base,rich] = scores.map(el => el.valueAsNumber);
      result.textContent = 'Изменение числа верных ответов после 10 шаблонов — ' + format(base-start) +
        ', после 40 примеров — ' + format(rich-start) + '. Разница между вторым и первым опытом — ' + format(rich-base) + '.';
    }
  }
  scores.forEach(el => el.addEventListener('input',compare));
  panel.querySelector('#print-record').addEventListener('click', () => {
    const invalid = scores.find(el => el.validity.badInput || (el.value && !el.validity.valid));
    if (invalid) { invalid.reportValidity(); return; }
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
