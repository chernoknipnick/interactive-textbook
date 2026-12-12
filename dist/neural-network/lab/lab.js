'use strict';
const {Network, sample, shift, dataset, score, rng} = DigitLab;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let seenTemplates = new Set();
let net = null, hiddenSize = 16, baseline = null, x = sample(3);
let neuron = 0, pixel = 2, recognized = false, busy = false, animation = 0;
const random = rng(781);
const fixed = n => n.toFixed(4).replace('.', ',');
const signed = n => (n >= 0 ? '+ ' : '− ') + fixed(Math.abs(n));
const labScroll = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';

// The edited drawing is no longer the template. Allow choosing that same digit to restore it.
const custom = new Option('Свой', '');
custom.disabled = true;
$('#example').append(custom);
for (let i = 0; i < 10; i++) {
  for (const id of ['#example', '#truth']) $(id).append(new Option(String(i), String(i)));
}
$('#example').value = '3';

// One tab stop per grid. Arrow keys move the focus, space or enter activates the button.
function tabStop(container, button) {
  const prior = container.querySelector('button[tabindex="0"]');
  if (prior) prior.tabIndex = -1;
  button.tabIndex = 0;
}
function keyboardGrid(container, columns) {
  container.addEventListener('keydown', e => {
    if (busy || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const items = [...container.children];
    const current = items.indexOf(e.target);
    if (current < 0) return;
    const rowStart = current - current % columns;
    const rowEnd = Math.min(rowStart + columns - 1, items.length - 1);
    const next = {
      ArrowLeft: Math.max(rowStart, current - 1), ArrowRight: Math.min(rowEnd, current + 1),
      ArrowDown: current + columns, ArrowUp: current - columns,
      Home: rowStart, End: rowEnd
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    if (items[next]) {
      tabStop(container, items[next]);
      items[next].focus();
    }
  });
}
keyboardGrid($('#drawing'), 8);
keyboardGrid($('#weights'), 8);
keyboardGrid($('#neurons'), 4);

let drawingPointer = null, paint = 1;
for (let i = 0; i < 64; i++) {
  const b = document.createElement('button');
  b.className = 'pixel';
  b.type = 'button';
  b.tabIndex = i === 0 ? 0 : -1;
  b.dataset.i = i;
  b.setAttribute('aria-label', 'Клетка ' + (Math.floor(i / 8) + 1) + ', ' + (i % 8 + 1));
  b.addEventListener('pointerdown', e => {
    if (busy || e.button !== 0 || !e.isPrimary || drawingPointer !== null) return;
    e.preventDefault();
    tabStop($('#drawing'), b);
    drawingPointer = e.pointerId;
    $('#drawing').setPointerCapture(e.pointerId);
    paint = x[i] > .5 ? 0 : 1;
    x[i] = paint;
    changed();
  });
  b.addEventListener('click', e => {
    if (e.detail === 0 && !busy) {
      x[i] = x[i] > .5 ? 0 : 1;
      changed();
    }
  });
  $('#drawing').append(b);
  $('#mini-input').append(document.createElement('i'));
  $('#review-grid').append(document.createElement('i'));

  const weight = document.createElement('button');
  weight.type = 'button';
  weight.tabIndex = i === pixel ? 0 : -1;
  weight.onclick = () => { pixel = i; renderInside(); };
  $('#weights').append(weight);
}
$('#drawing').addEventListener('lostpointercapture', e => {
  if (drawingPointer === e.pointerId) drawingPointer = null;
});
$('#drawing').addEventListener('pointermove', e => {
  if (drawingPointer !== e.pointerId || busy) return;
  const cell = document.elementFromPoint(e.clientX, e.clientY);
  if (cell?.classList.contains('pixel') && x[+cell.dataset.i] !== paint) {
    x[+cell.dataset.i] = paint;
    changed();
  }
});

function buildNeurons() {
  $('#neurons').replaceChildren();
  for (let j = 0; j < hiddenSize; j++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'neuron';
    b.textContent = j + 1;
    b.setAttribute('aria-label', 'Выбрать нейрон ' + (j + 1));
    b.onclick = () => { neuron = j; renderInside(); };
    $('#neurons').append(b);
  }
}
function paintInput() {
  $$('#drawing .pixel').forEach((b, i) => {
    const channels = [24 + Math.round(x[i]*201), 60 + Math.round(x[i]*178), 58 + Math.round(x[i]*161)];
    b.style.background = 'rgb(' + channels.join(',') + ')';
    b.setAttribute('aria-pressed', x[i] > .5);
  });
  $$('#review-grid i').forEach((m, i) => m.style.opacity = .12 + .88*x[i]);
  $$('#mini-input i').forEach((m, i) => m.style.opacity = .12 + .88*x[i]);
}

function changed(customDrawing = true) {
  recognized = false;
  clearTimeout(animation);
  if (customDrawing) $('#example').value = '';
  paintInput();
  $('#answer').textContent = '—';
  $('#drawing-outcome').textContent = 'Нажми «Распознать» или выбери набор для обучения.';
  setStep(0, false);
  $('#bars').replaceChildren();
  $('#stale').textContent = 'Нажми «Распознать», чтобы получить ответ на этот рисунок.';
  $('#formula').textContent = 'Сначала нажми «Распознать»';
  $('#activation').textContent = 'Здесь появится выход выбранного нейрона.';
  $('#truth').value = '';
  $('#learning-change').textContent = 'Укажи правильную цифру для этого рисунка.';
  $('#gradient-detail').textContent = '';
  setTrainingTrace();
  renderInside();
}

function tint(value, intensity) {
  const color = value >= 0 ? 'var(--lab-positive, #147d70)' : 'var(--lab-negative, #b95c30)';
  return 'color-mix(in srgb, ' + color + ' ' + intensity + '%, var(--lab-surface, white))';
}
function renderInside() {
  if (!net) return;
  const f = recognized ? net.forward(x) : null;
  $$('#drawing .pixel').forEach((b, i) => b.classList.toggle('chosen', i === pixel && recognized));
  $$('#neurons .neuron').forEach((b, j) => {
    b.classList.toggle('selected', j === neuron);
    b.setAttribute('aria-pressed', j === neuron);
    b.tabIndex = j === neuron ? 0 : -1;
    b.style.background = recognized ? tint(1, 6 + 28*Math.abs(f.h[j])) : 'var(--lab-surface, white)';
    b.title = recognized ? 'Выход нейрона ' + fixed(f.h[j]) : 'Сначала распознай рисунок';
  });
  $('#neuron-title').textContent = 'Нейрон ' + (neuron + 1) + ' под лупой';
  if (recognized) {
    const sum = f.z[neuron] - net.b1[neuron];
    $('#formula').innerHTML = fixed(sum) + ' ' + signed(net.b1[neuron]) + ' ≈ ' + fixed(f.z[neuron]) +
      '<br><small>Сумма 64 произведений плюс смещение. Числа округлены.</small>';
    $('#activation').textContent = 'Выход нейрона tanh(' + fixed(f.z[neuron]) + ') ≈ ' + fixed(f.h[neuron]) +
      '. Это число передаётся всем 10 выходным нейронам.';
  }
  $$('#weights button').forEach((b, i) => {
    const w = net.w1[neuron][i];
    b.textContent = w.toFixed(2).replace('.', ',');
    b.dataset.sign = w >= 0 ? '+' : '−';
    b.title = 'Вес клетки ' + (i + 1) + ' ≈ ' + fixed(w);
    b.style.background = tint(w, Math.min(34, 7 + Math.abs(w)*38));
    b.classList.toggle('chosen', i === pixel);
    b.setAttribute('aria-pressed', i === pixel);
    b.tabIndex = i === pixel ? 0 : -1;
    b.setAttribute('aria-label', 'Клетка ' + (i + 1) + ', вес ' + fixed(w));
  });
  $('#weight-calculation').innerHTML = fixed(x[pixel]) + ' × ' + fixed(net.w1[neuron][pixel]) +
    ' ≈ ' + fixed(x[pixel]*net.w1[neuron][pixel]) + '<br><small>Клетка ' + (pixel + 1) +
    '. Яркость, умноженная на вес, даёт вклад в сумму.</small>';
}

function percent(value) {
  return (value * 100).toLocaleString('ru-RU', {maximumFractionDigits:2}) + ' %';
}
function drawingReview(p, before = null) {
  const box = $('#drawing-outcome');
  if (x.every(value => !value)) {
    box.textContent = 'Поле пустое. Нарисуй цифру или выбери готовый пример.';
    return;
  }
  const best = p.indexOf(Math.max(...p));
  const previous = before ? before.indexOf(Math.max(...before)) : null;
  const lead = !before ? 'Ответ сети — ' : previous === best ? 'Ответ остался прежним — ' : 'Ответ сети — ' + previous + ' → ';
  box.textContent = lead + best + '. Оценка цифры ' + best + ' сейчас — ' + percent(p[best]) + '.';
}

function recognize(animate = true, before = null) {
  if (!net) return;
  recognized = true;
  if (animate) {
    const weights = net.w1[neuron];
    pixel = x.reduce((best, v, i) => Math.abs(v*weights[i]) > Math.abs(x[best]*weights[best]) ? i : best, 0);
  }
  const f = net.forward(x), best = f.p.indexOf(Math.max(...f.p));
  drawingReview(f.p, before);
  $('#answer').innerHTML = best + ' <small>предположение сети</small>';
  $('#bars').innerHTML = f.p.map((p, k) =>
    '<div class="bar-row ' + (k === best ? 'winner' : '') + '"><span>' + k +
    '</span><div class="track"><div class="fill" style="width:' + p*100 + '%"></div></div><span>' +
    (p*100).toFixed(1).replace('.', ',') + '%</span></div>'
  ).join('');
  $('#stale').textContent = x.every(v => v === 0)
    ? 'Поле пустое. Сеть всё равно выбирает одну из десяти цифр. При равных оценках показана первая из них.'
    : 'Оценки вычислены для текущего рисунка. Из-за округления сумма может слегка отличаться от 100 %.';
  renderInside();
  clearTimeout(animation);
  const blocks = [$('#mini-input'), $('#neurons'), $('#answer')];
  blocks.forEach(b => b.classList.remove('pulse'));
  if (animate && labScroll() !== 'instant') {
    let i = 0;
    const next = () => {
      if (i === blocks.length) return;
      blocks[i++].classList.add('pulse');
      animation = setTimeout(next, 550);
    };
    next();
  }
}
$('#recognize').onclick = () => {
  recognize();
  setStep(1, false);
  const bounds = $('#answer').getBoundingClientRect();
  if (bounds.top < 0 || bounds.bottom > innerHeight) {
    $('.result-card').scrollIntoView({behavior:labScroll(), block:'start'});
  }
};
$('#example').onchange = () => { x = sample(+$('#example').value); changed(false); };
$('#clear').onclick = () => { x = Array(64).fill(0); changed(); };
$('#shift').onclick = () => { x = shift(x, 1, 0); changed(); };
$('#noise').onclick = () => {
  let flips = 0;
  x = x.map(v => {
    if (random() >= .10) return v;
    flips++;
    return 1 - v;
  });
  if (!flips) {
    const i = Math.floor(random()*64);
    x[i] = 1 - x[i];
  }
  changed();
};

// Track the exact clean templates actually encountered, including single labelled steps.
const exampleKey = (pixels, digit) => digit + ':' + pixels.join('');
function showSplit() {
  const rows = DigitLab.evaluate(net);
  const known = rows.filter(r => seenTemplates.has(exampleKey(r.template, r.digit)));
  const right = group => group.reduce((n, item) => n + Number(item.correct), 0);
  const total = right(rows), familiar = right(known);
  const fraction = (n, size) => size ? n + ' из ' + size + ' · ' + percent(n/size) : 'Нет примеров';
  $('#known-score').textContent = fraction(familiar, known.length);
  $('#novel-score').textContent = fraction(total-familiar, rows.length-known.length);
  $('#control-note').textContent = !net.steps ?
    'Сеть ещё не училась. Все положения для неё новые.' : known.length ?
    'Знакомые и новые положения вместе дают ' + total + ' верных ответов из 60. Размеры групп зависят от обучающих примеров.' :
    'Твой рисунок отличается от исходных шаблонов. Все положения контрольных цифр пока новые.';
  return {total, diagonal:right(rows.filter(r => r.diagonal))};
}
function measure(before, results = showSplit()) {
  const after = results.total;
  $('#metric-before').textContent = 'До действия';
  $('#metric-after').textContent = 'После действия';
  $('#score-before').textContent = before + ' / 60';
  $('#score-after').textContent = after + ' / 60';
  $('#journey-baseline').textContent = baseline + ' / 60';
  $('#journey-now').textContent = after + ' / 60';
}
function setTrainingTrace(html = '') {
  let host = $('#training-trace');
  if (!host) {
    host = document.createElement('div');
    host.id = 'training-trace';
    $('#learning-change').after(host);
  }
  host.innerHTML = html;
}

function describeModel() {
  const size = +$('#hidden-size').value;
  if (!net) {
    $('#builder-status').textContent = 'Выбери размер скрытого слоя и нажми «Создать сеть».';
  } else {
    const prefix = 'Текущая сеть 64 → ' + net.hidden + ' → 10. ';
    $('#builder-status').textContent = prefix + (size !== hiddenSize ?
      'Новый размер применится после «Создать заново». Обучение будет сброшено.' :
      net.steps ? 'Выполнено шагов обучения — ' + net.steps + '.' : 'Сеть пока не обучена.');
  }
}
$('#truth').onchange = () => {
  $('#learning-change').textContent = $('#truth').value ?
    'Выбрана метка ' + $('#truth').value + '. Нажми «Сделать один шаг обучения».' :
    'Выбери цифру, чтобы сеть смогла сравнить свой прогноз с правильным ответом.';
  $('#gradient-detail').textContent = '';
  setTrainingTrace();
};
$('#train-one').onclick = () => {
  if (busy || !net) return;
  const v = $('#truth').value;
  if (v === '') {
    $('#learning-change').textContent = 'Выбери правильную цифру в поле выше. Сеть не знает её без твоей подсказки.';
    $('#truth').focus();
    return;
  }
  if (x.every(value => value === 0)) {
    $('#learning-change').textContent = 'Сначала нарисуй цифру или выбери готовый пример. Пустое поле не будем выдавать за цифру.';
    return;
  }
  const beforeScore = score(net);
  const r = net.train(x, +v);
  seenTemplates.add(exampleKey(x, +v));
  const trace = TrainingView.capture(net, x, +v, r);
  setTrainingTrace(TrainingView.render(trace, {call:'const r = net.train(x, +v);'}));
  neuron = 0;
  pixel = trace.index;
  recognize(false, r.probabilities);
  measure(beforeScore);
  $('#learning-change').innerHTML = 'Ответ для твоего рисунка <b>' + trace.predicted + ' → ' + trace.afterPredicted +
    '</b>. ' + (trace.afterPredicted === +v ? 'Ответ совпадает с меткой.' : 'Сеть пока выбирает другую цифру.') +
    '<br>Оценка выбранной цифры ' + v + ' <b>' + percent(trace.labelProbability) + ' → ' + percent(trace.afterLabelProbability) +
    '</b>.<br>Ошибка на этом рисунке <b>' + fixed(r.loss) + ' → ' + fixed(r.afterLoss) +
    '</b>.<br>Нейрон 1, вес клетки ' + (pixel + 1) + ' <b>' + fixed(trace.oldWeight) + ' → ' + fixed(trace.newWeight) +
    '</b>.<br>Один шаг не гарантирует улучшения на остальных рисунках.';
  $('#gradient-detail').textContent = 'Для этой связи ' + fixed(trace.oldWeight) + ' − ' + fixed(r.rate) +
    ' × (' + fixed(trace.gradient) + ') ≈ ' + fixed(trace.newWeight) + '.';
  $('#model-state').textContent = 'Сеть обновлена по твоей подсказке. Всего шагов обучения — ' + net.steps + '.';
  describeModel();
  setStep(2, false);
};

// Build a fresh candidate independently. A failed run must leave the learner's model usable.
async function trainSet(diverse) {
  if (busy || !net) return;
  const controls = $$('.builder button, .builder select, #experience button, #experience select')
    .filter(b => !b.disabled);
  const focus = document.activeElement;
  busy = true;
  controls.forEach(b => b.disabled = true);
  try {
    const before = score(net), beforePrediction = net.forward(x).p;
    const encountered = new Set();
    const candidate = new Network(42, hiddenSize);
    const data = dataset(diverse), r = rng(431);
    let trace;
    for (let i = 0; i < 4000; i++) {
      const t = data[Math.floor(r()*data.length)];
      const change = candidate.train(t.x, t.y);
      encountered.add(t);
      if (i === 0) trace = TrainingView.capture(candidate, t.x, t.y, change);
      if ((i + 1) % 250 === 0) {
        $('#model-state').textContent = 'Обучение ' + (i + 1) + ' / 4000 шагов…';
        $('#drawing-outcome').textContent = $('#model-state').textContent;
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    const detail = TrainingView.render(trace, {runSize:data.length, call:'const change = candidate.train(t.x, t.y);'});
    net = candidate;
    seenTemplates = new Set([...encountered].map(t => exampleKey(t.x, t.y)));
    const results = showSplit();
    setTrainingTrace(detail);
    measure(before, results);
    ObservationSheet.save(diverse, results.total, results.diagonal);
    $('#truth').value = '';
    $('#metric-before').textContent = 'Предыдущая сеть';
    $('#metric-after').textContent = 'Новая сеть · ' + data.length + (diverse ? ' примеров' : ' шаблонов');
    $('#model-state').textContent = 'Сеть обучена на ' + data.length + ' рисунках за 4000 шагов. ' +
      (diverse ? 'В набор входят сдвинутые цифры.' : 'В набор входят только исходные шаблоны.');
    $('#learning-change').textContent = 'Обучение началось с исходных весов. Теперь можно сделать отдельный шаг на своём рисунке.';
    $('#gradient-detail').textContent = '';
    recognize(true, beforePrediction);
    describeModel();
    setStep(2, false);
  } catch (error) {
    $('#model-state').textContent = 'Не удалось завершить обучение. Попробуй ещё раз.';
    $('#drawing-outcome').textContent = $('#model-state').textContent;
    console.error(error);
  } finally {
    busy = false;
    controls.forEach(b => b.disabled = false);
    if (controls.includes(focus) && !$('main').hidden) focus.focus({preventScroll:true});
  }
}
$('#train-base').onclick = () => trainSet(false);
$('#train-rich').onclick = () => trainSet(true);
$('#reset').onclick = () => {
  if (!net || busy) return;
  net = new Network(42, hiddenSize);
  seenTemplates.clear();
  neuron = 0;
  pixel = 2;
  changed(false);
  measure(baseline);
  $('#metric-before').textContent = 'Без обучения';
  $('#metric-after').textContent = 'Сейчас';
  ObservationSheet.begin(hiddenSize, baseline);
  describeModel();
  $('#model-state').textContent = 'Восстановлены исходные веса и нулевые смещения. Рисунок сохранён.';
  $('#drawing-outcome').textContent = 'Обучение сброшено. Нажми «Распознать», чтобы проверить рисунок снова.';
  $('#learning-change').textContent = 'Начни новый опыт или укажи метку для своего рисунка.';
};
const instructions = [
  ['Начни с одного нажатия', 'Выбери пример или нарисуй цифру. Нажми «Распознать». Сеть использует веса, сохраняя их значения.'],
  ['Проследи один расчёт', 'Выбери круглый нейрон. Раскрой «Покажи веса» и нажми на клетку. Вклад в сумму равен произведению яркости и веса.'],
  ['Исправь и проверь', 'Укажи правильную цифру и сделай шаг обучения. Сравни ошибку на рисунке и число верных ответов на новых примерах.']
];
function setStep(i, scroll = true) {
  $$('[data-step]').forEach(b => {
    b.classList.toggle('active', +b.dataset.step === i);
    b.setAttribute('aria-pressed', +b.dataset.step === i);
  });
  $('#instruction').innerHTML = '<b>' + instructions[i][0] + '</b>' + instructions[i][1];
  if (!scroll) return;
  if (i === 1) {
    if (!recognized) recognize();
    $('#weights-details').open = true;
  }
  const target = [$('#drawing'), $('#inside-card'), $('#train-card')][i];
  const jump = [$('#drawing [tabindex="0"]'), $('#neurons [tabindex="0"]'), $('#truth')][i];
  jump.focus({preventScroll:true});
  target.scrollIntoView({behavior:labScroll(), block:i === 0 ? 'center' : 'start'});
}
$$('[data-step]').forEach(b => b.onclick = () => setStep(+b.dataset.step));
paintInput();
window.labDebug = {get net(){return net;}, get input(){return x;}};

function createNetwork() {
  if (busy) return;
  hiddenSize = +$('#hidden-size').value;
  net = new Network(42, hiddenSize);
  neuron = 0;
  pixel = 2;
  baseline = score(net);
  buildNeurons();
  describeModel();
  $('#hidden-count').textContent = hiddenSize + (hiddenSize === 24 ? ' нейрона' : ' нейронов');
  $('#network-count').textContent = 'В модели ' + (74*hiddenSize) + (hiddenSize === 8 ? ' веса и ' : ' весов и ') +
    (hiddenSize + 10) +
    (hiddenSize === 24 ? ' смещения.' : ' смещений.');
  $('#architecture-note').textContent = 'Текущая архитектура 64 → ' + hiddenSize + ' → 10, tanh и softmax.';
  $('#model-state').textContent = 'Сеть создана со случайными весами. Пока она не училась. Даже верный ответ на одну цифру может быть случайным.';
  $('#create-network').textContent = 'Создать заново без обучения';
  $('#hidden-size').dataset.applied = hiddenSize;
  changed(false);
  seenTemplates.clear();
  measure(baseline);
  ObservationSheet.begin(hiddenSize, baseline);
  $('#metric-before').textContent = 'Без обучения';
  $('#metric-after').textContent = 'Сейчас';
  setStep(0, false);
  $('#instruction').innerHTML = '<b>Проверь сеть до обучения</b>Нажми «Распознать». Пока веса случайные. Затем раскрой один расчёт и переходи к обучению.';
  $('#journey-note').textContent = 'Сравниваем результаты на одних и тех же 60 контрольных рисунках.';
  startAssembly();
}
$('#create-network').onclick = createNetwork;
$('#hidden-size').onchange = describeModel;
