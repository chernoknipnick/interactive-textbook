(()=>{
  const $=s=>document.querySelector(s);
  const items=[...document.querySelectorAll('#items .ticket')],field=$('#filter'),expand=$('#expand');
  const normal=str=>str.toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/\s+/g,' ').trim();
  const text=items.map(d=>normal(d.innerText+' '+d.textContent));
  const shown=()=>items.filter(d=>!d.hidden);
  function label(){
    expand.textContent=shown().every(d=>d.open)?'Свернуть все':'Раскрыть все';
  }
  function filter(){
    const q=normal(field.value);
    const number=q.match(/^(?:билет\s*)?(?:№|#)?\s*(\d{1,3})$/);
    const terms=q.split(/\s+/);
    items.forEach((item,i)=>{item.hidden=number?Number(item.dataset.ticket)!==Number(number[1]):!terms.every(t=>text[i].includes(t))});
    const count=shown().length;
    $('#ticket-counter').textContent=q?'Найдено '+count+' из 40':'Все 40 билетов';
    $('#clear').hidden=!q;
    $('#none').hidden=!!count;
    expand.hidden=!count;
    label();
  }
  field.addEventListener('input',filter);
  $('#clear').onclick=()=>{field.value='';filter();field.focus()};
  expand.onclick=()=>{const list=shown(),open=!list.every(d=>d.open);list.forEach(d=>d.open=open);label()};
  items.forEach(d=>d.addEventListener('toggle',label));
  $('.filter').hidden=false;
  function follow(){
    if(!/^#ticket-\d+$/.test(location.hash))return;
    const d=document.getElementById(location.hash.slice(1));
    if(!d)return;
    if(d.hidden){field.value='';filter()}
    d.open=true;
    requestAnimationFrame(()=>d.scrollIntoView({block:'start'}));
  }
  addEventListener('hashchange',follow);
  filter();follow();
})();
