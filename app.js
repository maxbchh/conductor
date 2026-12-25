(() => {
'use strict';
const SUPABASE_URL='https://yycaxmfljqzfkjukplkz.supabase.co';
const SUPABASE_KEY='sb_publishable_Ur6yP5_7LQ-9DGmriBJIpw_zIWJiM7T';
const $=id=>document.getElementById(id);
const money=n=>Number(n||0).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' BYN';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=p=>p+'_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,7);
let productScannerStream=null,productScannerFrame=0,productScannerBusy=false;
let db={routes:[],vehicles:[],shifts:[],tickets:[],schedules:[],cards:[],cardTransactions:[],cashShifts:[],news:[],},activeScheduleFolder=null,client=null,currentShift=null,currentCashShift=null,lastTicket=null,lastTickets=[],toastTimer,realtimeChannel=null,realtimeRefreshTimer=null,realtimeLoading=false,gameClockState=null,gameClockSaving=false;
const statusOptions=['В эксплуатации','На рейсе','Не в эксплуатации','Ремонт','Капитальный ремонт','Списан','Выведен из эксплуатации'];
function toast(s,type=''){const el=$('toast');el.textContent=s;el.className='toast show '+type;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),3000)}
function setCloud(s,cls){$('cloudState').className='cloud-state '+cls;$('cloudState').innerHTML='<i></i> '+s}

function getGameClockMs(){
 if(!gameClockState)return Date.now();
 const base=Date.parse(gameClockState.base_time),updated=Date.parse(gameClockState.updated_at);
 if(!Number.isFinite(base))return Date.now();
 const elapsed=gameClockState.is_paused?0:Math.max(0,Date.now()-(Number.isFinite(updated)?updated:Date.now()))*Number(gameClockState.rate||1);
 return base+elapsed;
}
function formatGameTimeOnly(ms=getGameClockMs()){return new Date(ms).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}
function formatGameDateTime(ms=getGameClockMs()){return new Date(ms).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})}
function gameClockInputValue(ms){const d=new Date(ms),p=n=>String(n).padStart(2,'0');return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+'T'+p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds())}
function renderGameClock(){
 const ms=getGameClockMs(),d=new Date(ms),clock=$('gameClock'),date=$('gameDate'),paused=!!gameClockState?.is_paused,rate=Number(gameClockState?.rate||1);
 if(clock)clock.textContent=gameClockState?d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'--:--:--';
 if(date)date.textContent=gameClockState?d.toLocaleDateString('ru-RU',{day:'2-digit',month:'long',year:'numeric'}):'--.--.----';
 if($('gameClockLarge'))$('gameClockLarge').textContent=gameClockState?d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'--:--:--';
 if($('gameClockLargeDate'))$('gameClockLargeDate').textContent=gameClockState?d.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long',year:'numeric'}):'Дата не загружена';
 if($('gameClockStatus'))$('gameClockStatus').textContent=!gameClockState?'Часы не загружены':paused?'Игровое время остановлено':'Игровое время идёт · '+rate+'×';
 if($('gameClockDot'))$('gameClockDot').classList.toggle('paused',paused);
 if($('gameClockPause'))$('gameClockPause').textContent=paused?'▶ Продолжить время':'Ⅱ Остановить время';
 if($('gameClockRate')&&document.activeElement!==$('gameClockRate'))$('gameClockRate').value=String(rate);
 if($('gameClockManual')&&$('gameClockManual').dataset.touched!=='1'&&gameClockState)$('gameClockManual').value=gameClockInputValue(ms);
 const ids=['gameClockPause','gameClockRate','gameClockBackHour','gameClockBack15','gameClockForward15','gameClockForwardHour','gameClockManual','gameClockSet'];
 ids.forEach(id=>{const el=$(id);if(el)el.disabled=!gameClockState||gameClockSaving});
 if(!currentShift&&$('tripGameTime')&&gameClockState&&document.activeElement!==$('tripGameTime'))$('tripGameTime').value=formatGameTimeOnly(ms);
}
async function persistGameClock(baseMs,rate,paused){
 if(!client||!gameClockState||gameClockSaving)return false;
 if(!Number.isFinite(baseMs)||!Number.isFinite(Number(rate))||Number(rate)<=0)return false;
 gameClockSaving=true;renderGameClock();
 try{
  const now=new Date().toISOString(),payload={id:'main',base_time:new Date(baseMs).toISOString(),updated_at:now,rate:Number(rate),is_paused:!!paused};
  const q=await client.from('conductor_game_clock').upsert(payload,{onConflict:'id'}).select().single();
  if(q.error)throw q.error;
  gameClockState=q.data;if($('gameClockManual'))$('gameClockManual').dataset.touched='0';return true;
 }catch(e){toast('Не удалось изменить игровое время: '+(e.message||String(e)),'error');return false}
 finally{gameClockSaving=false;renderGameClock()}
}
async function toggleGameClockPause(){if(!gameClockState)return;await persistGameClock(getGameClockMs(),gameClockState.rate,!gameClockState.is_paused)}
async function changeGameClockRate(value){if(!gameClockState)return;const rate=Number(value);if(![.25,.5,1,2,4,8,16].includes(rate)){toast('Недопустимая скорость игрового времени','error');renderGameClock();return}await persistGameClock(getGameClockMs(),rate,gameClockState.is_paused)}
async function jumpGameClock(minutes){if(!gameClockState)return;await persistGameClock(getGameClockMs()+minutes*60000,gameClockState.rate,gameClockState.is_paused)}
async function setGameClockManually(){if(!gameClockState)return;const value=$('gameClockManual').value,ms=Date.parse(value);if(!value||!Number.isFinite(ms)){toast('Укажи корректные дату и время','error');return}const ok=await persistGameClock(ms,gameClockState.rate,gameClockState.is_paused);if(ok)toast('Игровое время установлено','success')}

function showModal(html){$('modalContent').innerHTML=html;$('modalLayer').classList.add('open');$('modalLayer').setAttribute('aria-hidden','false')}
function stopProductScanner(){if(productScannerFrame)cancelAnimationFrame(productScannerFrame);productScannerFrame=0;productScannerBusy=false;if(productScannerStream){productScannerStream.getTracks().forEach(t=>t.stop());productScannerStream=null}}
function closeModal(){stopProductScanner();$('modalLayer').classList.remove('open');$('modalLayer').setAttribute('aria-hidden','true')}
function activeRoute(){return db.routes.find(r=>r.id===$('saleRoute').value)||null}
function activeVehicle(){return currentShift?db.vehicles.find(v=>v.id===currentShift.vehicle_id):null}
function activeTripRoute(){return currentShift?db.routes.find(r=>r.id===currentShift.route_id):null}
function fillSelect(el,items,placeholder){el.innerHTML=placeholder?'<option value="">'+esc(placeholder)+'</option>':'';items.forEach(x=>{const o=document.createElement('option');o.value=x.value;o.textContent=x.label;el.appendChild(o)})}
function cleanRouteDisplayName(name){return String(name||'').replace(/\s*\(обратный\)$/i,'').replace(/^\s*РЕЙС\s*/i,'').trim()}
function routeDirectionDisplay(r){return r?.direction==='return'||/\(обратный\)$/i.test(r?.name||'')?'02':'01'}
function renderRouteSelects(){
 const routes=db.routes.filter(r=>r.city==='Тверь'&&!r.archived_at),opts=routes.map(r=>({value:r.id,label:cleanRouteDisplayName(r.name)+' · '+routeDirectionDisplay(r)})),old=$('saleRoute').value;
 fillSelect($('saleRoute'),opts,'Выберите маршрут');fillSelect($('liveRoute'),opts,'Выбери маршрут');if(currentShift?.route_id&&routes.some(r=>r.id===currentShift.route_id))$('liveRoute').value=currentShift.route_id;
 const chosen=currentShift?(currentShift.route_id||''):old;if(chosen&&routes.some(r=>r.id===chosen))$('saleRoute').value=chosen;else if(currentShift)$('saleRoute').value='';
 updateSaleStops();renderVehicleSelect();renderInfo();if(currentShift)syncTripStops();
}
function updateSaleStops(){
 const r=activeRoute(),from=$('saleFrom'),to=$('saleTo'),oldFrom=from.value,oldTo=to.value,start=currentShift?Number(currentShift.current_stop_index||0):Math.max(0,Number(oldFrom||0));
 fillSelect(from,(r?.stops||[]).map((s,i)=>({value:String(i),label:s})), '');
 const end=currentShift&&currentShift.end_stop_index!=null?Number(currentShift.end_stop_index):((r?.stops?.length||1)-1);
 fillSelect(to,(r?.stops||[]).map((s,i)=>({value:String(i),label:s})).filter(x=>Number(x.value)>start&&Number(x.value)<=end), '');
 if(r&&start<r.stops.length)from.value=String(currentShift?start:(oldFrom!==''&&Number(oldFrom)<r.stops.length?oldFrom:'0'));
 if(r&&oldTo!==''&&Number(oldTo)>start)to.value=oldTo;
 from.disabled=!!currentShift;updateFare();
}
function updateFare(){
 const r=activeRoute(),a=Number($('saleFrom').value),b=Number($('saleTo').value),start=currentShift?Number(currentShift.current_stop_index||0):a,end=currentShift&&currentShift.end_stop_index!=null?Number(currentShift.end_stop_index):(r?.stops?.length||0)-1,valid=!!currentCashShift&&!!r&&!r.archived_at&&Number.isInteger(a)&&Number.isInteger(b)&&a===start&&b>a&&b<=end;
 const stops=valid?b-a:0,segments=Array.isArray(r?.segment_fares)?r.segment_fares:[],segmentTotal=valid&&segments.length>=b?segments.slice(a,b).reduce((sum,v)=>sum+Number(v||0),0):stops*Number(r?.fare_per_stop||0),per=stops?segmentTotal/stops:Number(r?.fare_per_stop||0),mult=Number($('saleFare').value||1),qty=Math.max(1,Math.min(20,Number($('saleQty').value)||1));
 const total=segmentTotal*mult*qty;
 $('stopCount').textContent=valid?stops:'—';$('farePerStop').textContent=r?money(per):'—';$('saleTotal').textContent=money(total);
 return {r,a,b,stops,per,mult,qty,total,valid};
}
function renderVehicleSelect(){
 const city=$('tripCity').value||'Тверь';
 const vehicles=db.vehicles.filter(v=>v.city===city&&v.status==='В эксплуатации');
 const old=$('tripVehicle').value;fillSelect($('tripVehicle'),vehicles.map(v=>({value:v.id,label:(v.number||v.model)+' · '+v.model})),'Выберите подвижной состав');
 if(vehicles.some(v=>v.id===old))$('tripVehicle').value=old;
}
function renderInfo(){
 const route=activeTripRoute(),vehicle=activeVehicle();
 $('gameClock').textContent=currentShift?.game_time||$('tripGameTime').value||'—';
 $('infoRoute').textContent=route?cleanRouteDisplayName(route.name)+' · '+routeDirectionDisplay(route):'—';$('infoVehicle').textContent=vehicle?(vehicle.number+' · '+vehicle.model):(currentShift?.vehicle_label||'—');
 $('infoGameTime').textContent=currentShift?.game_time||'—';if($('liveRoute'))$('liveRoute').value=currentShift?.route_id||'';if($('liveRouteControls'))$('liveRouteControls').style.display=currentShift?'grid':'none';if($('liveCurrentStop'))$('liveCurrentStop').disabled=!!currentShift;if($('tripNextStop'))$('tripNextStop').disabled=!currentShift||!activeTripRoute()||Number(currentShift.current_stop_index||0)>=Math.min(Number(currentShift.end_stop_index??((activeTripRoute()?.stops?.length||1)-1)),(activeTripRoute()?.stops?.length||1)-1);if($('cashNextStop'))$('cashNextStop').disabled=$('tripNextStop')?.disabled??true;
 const activeStops=activeTripRoute()?.stops||[],cur=Number(currentShift?.current_stop_index||0);$('infoCurrentStop').textContent=currentShift&&activeStops[cur]?activeStops[cur]:'—';$('infoNextStop').textContent=currentShift&&activeStops[cur+1]?activeStops[cur+1]:'—';$('cashContext').textContent=currentShift?(route?'Маршрут '+cleanRouteDisplayName(route.name)+' · направление '+routeDirectionDisplay(route)+' · ':'Водительская смена · ')+(vehicle?.number||currentShift.vehicle_label||''):'Водительская смена не открыта';if($('cashShiftStatus'))$('cashShiftStatus').textContent=currentCashShift?'Кассовая смена открыта':'Кассовая смена закрыта';if($('openCashShift'))$('openCashShift').disabled=!!currentCashShift;if($('closeCashShift'))$('closeCashShift').disabled=!currentCashShift;
 const shiftBadge=$('shiftBadge');if(shiftBadge){shiftBadge.textContent=currentShift?'Смена открыта':'Смена закрыта';shiftBadge.className='shift-badge '+(currentShift?'open':'closed');}
 $('startShift').disabled=!!currentShift;$('endShift').disabled=!currentShift;if($('tripScheduleFolder'))renderTripScheduleOptions();
}
function renderStats(){
 const tickets=currentCashShift?db.tickets.filter(t=>t.cash_shift_id===currentCashShift.id&&!t.archived_at):[];
 $('shiftTickets').textContent=tickets.length;
 $('shiftRevenue').textContent=money(tickets.reduce((s,t)=>s+Number(t.amount||0),0));
}
function renderFleet(){
 const city=$('dbCity').value||'Тверь',q=$('fleetSearch').value.toLowerCase();
 const rows=db.vehicles.filter(v=>v.city===city&&!v.archived_at&&[v.number,v.model,v.status].join(' ').toLowerCase().includes(q));
 $('fleetList').innerHTML=rows.length?'<table><thead><tr><th>Подвижной состав</th><th>Маршруты</th><th>Статус</th><th></th></tr></thead><tbody>'+rows.map(v=>'<tr><td><span class="row-title">'+esc(v.number)+'</span><span class="subtext">'+esc(v.model)+(v.build_date?' · '+esc(v.build_date):'')+'</span></td><td>'+esc((v.routes||[]).join(', ')||'—')+'</td><td><span class="status-tag '+(v.status==='В эксплуатации'?'active':/ремонт/i.test(v.status)?'repair':'')+'">'+esc(v.status)+'</span></td><td><button class="table-action" data-edit-vehicle="'+esc(v.id)+'">Изменить</button><button class="table-action" data-archive-vehicle="'+esc(v.id)+'">Удалить</button></td></tr>').join('')+'</tbody></table>':'<div class="empty-state">В этом парке пока нет подвижного состава</div>';
}
function groupedRouteRows(rows){const groups=new Map();rows.forEach(r=>{const base=String(r.name||'').replace(/\s*\(обратный\)$/i,'').replace(/^\s*РЕЙС\s*/i,'').trim(),key=r.pair_id||base;if(!groups.has(key))groups.set(key,{name:base,primary:r,reverse:null,count:0});const g=groups.get(key);g.count++;if(r.direction==='return'||/\(обратный\)$/i.test(r.name||'')){g.reverse=r;if(!g.primary||g.primary.direction==='return')g.primary=r}else if(!g.primary||g.primary.direction==='return')g.primary=r});return [...groups.values()]}
function renderTripRoutes(){const rows=groupedRouteRows(db.routes.filter(r=>r.city==='Тверь'&&!r.archived_at));$('tripRoutesList').innerHTML=rows.length?'<table><thead><tr><th>Маршрут</th><th>Остановки</th><th>Тарифы по перегонам</th><th></th></tr></thead><tbody>'+rows.map(g=>{const r=g.primary;return '<tr><td><b>'+esc(g.name)+'</b><div class="subtext">'+(g.count>1?'Два направления':'Одно направление')+'</div></td><td>'+r.stops.length+'</td><td>'+money(r.fare_per_stop)+'</td><td><button class="table-action" data-trip-edit-route="'+esc(r.id)+'">Изменить</button><button class="table-action" data-trip-select-route="'+esc(r.id)+'">Выбрать</button></td></tr>'}).join('')+'</tbody></table>':'<div class="empty-state">Маршрутов пока нет. Нажми «Создать маршрут», чтобы добавить первый.</div>'}
function renderRoutes(){
 const city=$('routesCity').value||'Тверь',rows=groupedRouteRows(db.routes.filter(r=>r.city===city&&!r.archived_at));
 $('routesList').innerHTML=rows.length?'<table><thead><tr><th>Маршрут</th><th>Остановки</th><th>Тарифы по перегонам</th><th></th></tr></thead><tbody>'+rows.map(g=>{const r=g.primary;return '<tr><td><span class="row-title">'+esc(g.name)+'</span><span class="subtext">'+esc(r.city)+' · '+(g.count>1?'02 направления':'01 направление')+'</span></td><td>'+((r.stops||[]).length)+' остановок</td><td>'+money(r.fare_per_stop)+'</td><td><button class="table-action" data-edit-route="'+esc(r.id)+'">Изменить</button><button class="table-action" data-archive-route="'+esc(r.id)+'">Удалить</button></td></tr>'}).join('')+'</tbody></table>':'<div class="empty-state">Маршруты не найдены</div>';
}

function makeVirtualCardNumber(){
 const used=new Set(db.cards.map(c=>String(c.card_number||'')));
 let number='';
 do{number='9900'+Array.from({length:3},()=>String(Math.floor(Math.random()*10000)).padStart(4,'0')).join('')}while(used.has(number));
 return number;
}
function displayVirtualCardNumber(value){return String(value||'').replace(/(\d{4})(?=\d)/g,'$1 ')}
function renderCards(){
 const el=$('cardsList');if(!el)return;
 el.innerHTML=db.cards.length?db.cards.map(c=>{
  const color=['blue','violet','green','dark'].includes(c.card_color)?c.card_color:'blue';
  return '<article class="virtual-card-row"><div class="virtual-card-face '+color+'"><div class="virtual-card-face-top"><b>'+esc(c.bank_name||'Банк «Кондуктор»')+'</b><span>КОНДУКТОР · ИГРА</span></div><div class="virtual-card-number">'+esc(displayVirtualCardNumber(c.card_number))+'</div><div class="virtual-card-face-bottom"><span>'+esc(c.holder)+'</span><b>'+esc(c.card_type||'Классическая')+'</b></div></div><div class="virtual-card-meta"><b>'+esc(c.label||'Виртуальная карта')+'</b><span class="subtext">'+esc(c.bank_name||'Банк «Кондуктор»')+' · '+esc(c.card_type||'Классическая')+'</span><strong>'+money(c.balance)+'</strong><div class="virtual-card-actions"><button class="table-action" data-card-topup="'+esc(c.id)+'">Пополнить</button><button class="table-action" data-card-withdraw="'+esc(c.id)+'">Списать</button><button class="table-action" data-card-empty="'+esc(c.id)+'">Обнулить</button><button class="table-action" data-card-history="'+esc(c.id)+'">История</button><button class="table-action" data-edit-card="'+esc(c.id)+'">Настроить</button></div></div></article>';
 }).join(''):'<div class="empty-state">Пока нет виртуальных карт. Нажми «＋ Создать карту», чтобы выпустить первую.</div>';
}
function openCardHistory(card){
 const rows=db.cardTransactions.filter(t=>t.card_id===card.id).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
 const labels={top_up:'Пополнение',withdrawal:'Списание',empty:'Обнуление баланса',purchase:'Покупка билета'};
 showModal('<p class="eyebrow">ВИРТУАЛЬНЫЙ БАНК · ИСТОРИЯ</p><h2>'+esc(card.label||'Карта')+'</h2><p class="muted">'+esc(card.bank_name||'Банк «Кондуктор»')+' · '+esc(displayVirtualCardNumber(card.card_number))+'</p><div class="card-history-list">'+(rows.length?rows.map(t=>'<div class="card-history-row"><div><b>'+esc(labels[t.transaction_type]||'Операция')+'</b><small>'+new Date(t.created_at).toLocaleString('ru-RU')+(t.ticket_numbers?' · билет № '+esc(t.ticket_numbers):'')+'</small></div><div><b>'+money(t.amount)+'</b><small>Остаток: '+money(t.balance_after)+'</small></div></div>').join(''):'<div class="empty-state">Операций пока нет</div>')+'</div>');
}
async function adjustVirtualCard(cardId,action){
 const card=db.cards.find(c=>c.id===cardId);if(!card)return;
 let amount=null;
 if(action==='empty'){
  if(!confirm('Обнулить баланс карты '+(card.label||'')+'? Вся сумма будет записана в историю.'))return;
 }else{
  const label=action==='top_up'?'Сумма пополнения (BYN)':'Сумма списания (BYN)';
  const raw=prompt(label,'10.00');if(raw===null)return;
  amount=Number(String(raw).replace(',','.'));
  if(!Number.isFinite(amount)||amount<=0){toast('Укажи сумму больше нуля','error');return}
 }
 try{
  const q=await client.rpc('conductor_adjust_virtual_card',{p_card_id:cardId,p_action:action,p_amount:amount,p_note:action==='top_up'?'Пополнение виртуального счёта':action==='withdrawal'?'Списание с виртуального счёта':'Баланс обнулён вручную'});
  if(q.error)throw q.error;
  if(!q.data?.ok)throw new Error('Операция не выполнена');
  db.cards=db.cards.map(c=>c.id===cardId?{...c,balance:Number(q.data.balance)}:c);
  if(q.data.transaction)db.cardTransactions.unshift(q.data.transaction);
  renderCards();toast(action==='top_up'?'Баланс пополнен':action==='withdrawal'?'Средства списаны':'Баланс обнулён','success');
 }catch(e){toast('Ошибка операции: '+(e.message||String(e)),'error')}
}
function openCardEditor(card){
 const edit=!!card,number=card?.card_number||makeVirtualCardNumber();
 showModal('<p class="eyebrow">ВИРТУАЛЬНЫЙ БАНК «КОНДУКТОР»</p><h2>'+(edit?'Настроить карту':'Выпустить виртуальную карту')+'</h2><p class="hint">Это игровая карта. Номер выдуманный, не является банковским реквизитом. Не вводи данные настоящих карт.</p><div class="field-grid"><label class="field"><span>Владелец</span><input id="cardHolder" maxlength="80" value="'+esc(card?.holder||'')+'"></label><label class="field"><span>Название карты</span><input id="cardLabel" maxlength="80" value="'+esc(card?.label||'Карта Conductor')+'"></label><label class="field full"><span>Название виртуального банка</span><input id="cardBank" maxlength="50" value="'+esc(card?.bank_name||'Банк «Кондуктор»')+'"></label><label class="field full"><span>Выдуманный номер карты · 16 цифр</span><input id="cardNumber" inputmode="numeric" autocomplete="off" maxlength="16" value="'+esc(number)+'"></label><label class="field"><span>Тип карты</span><select id="cardType"><option '+((card?.card_type||'Классическая')==='Классическая'?'selected':'')+'>Классическая</option><option '+(card?.card_type==='Транспортная'?'selected':'')+'>Транспортная</option><option '+(card?.card_type==='Премиальная'?'selected':'')+'>Премиальная</option><option '+(card?.card_type==='Молодёжная'?'selected':'')+'>Молодёжная</option></select></label><label class="field"><span>Цвет карты</span><select id="cardColor"><option value="blue" '+((card?.card_color||'blue')==='blue'?'selected':'')+'>Синий</option><option value="violet" '+(card?.card_color==='violet'?'selected':'')+'>Фиолетовый</option><option value="green" '+(card?.card_color==='green'?'selected':'')+'>Зелёный</option><option value="dark" '+(card?.card_color==='dark'?'selected':'')+'>Тёмный</option></select></label>'+(edit?'':'<label class="field full"><span>Начальный баланс (BYN)</span><input id="cardInitialBalance" type="number" min="0" step=".01" value="0"></label>')+'</div><div class="modal-actions"><button id="saveCard" class="primary-btn">Сохранить карту</button></div>');
 $('cardNumber').addEventListener('input',()=>{$('cardNumber').value=$('cardNumber').value.replace(/\D/g,'').slice(0,16)});
 $('saveCard').onclick=async()=>{
  const p={holder:$('cardHolder').value.trim(),label:$('cardLabel').value.trim()||'Виртуальная карта',bank_name:$('cardBank').value.trim()||'Банк «Кондуктор»',card_number:$('cardNumber').value.trim(),card_type:$('cardType').value,card_color:$('cardColor').value};
  const initial=edit?0:Math.max(0,Number($('cardInitialBalance').value)||0);
  if(!p.holder){toast('Укажи владельца карты','error');return}
  if(!/^\d{16}$/.test(p.card_number)){toast('Номер карты должен содержать ровно 16 цифр','error');return}
  if(db.cards.some(c=>c.card_number===p.card_number&&c.id!==card?.id)){toast('Такой выдуманный номер уже занят','error');return}
  try{
   const q=edit?await client.from('conductor_cards').update(p).eq('id',card.id).select().single():await client.from('conductor_cards').insert({...p,id:uid('card'),balance:0}).select().single();
   if(q.error)throw q.error;
   let saved=q.data;
   if(edit)db.cards=db.cards.map(c=>c.id===card.id?saved:c);else db.cards.push(saved);
   if(!edit&&initial>0){
    const top=await client.rpc('conductor_adjust_virtual_card',{p_card_id:saved.id,p_action:'top_up',p_amount:initial,p_note:'Начальное пополнение при выпуске карты'});
    if(top.error)throw top.error;
    saved={...saved,balance:Number(top.data.balance)};
    db.cards=db.cards.map(c=>c.id===saved.id?saved:c);
    if(top.data.transaction)db.cardTransactions.unshift(top.data.transaction);
   }
   closeModal();renderCards();toast(edit?'Данные карты сохранены':'Виртуальная карта выпущена','success');
  }catch(e){toast('Ошибка карты: '+(e.message||String(e)),'error')}
 };
}
function renderTickets(){
 const active=db.tickets.filter(t=>!t.archived_at);
 const rows=[...active].sort((a,b)=>b.ticket_number-a.ticket_number).slice(0,100);
 $('ticketCount').textContent=active.length+' билетов';
 $('ticketsList').innerHTML=rows.length?'<table><thead><tr><th>Билет</th><th>Маршрут</th><th>Откуда → Куда</th><th>Тариф</th><th>Оплата</th><th>Сумма</th></tr></thead><tbody>'+rows.map(t=>'<tr><td><b>#'+t.ticket_number+'</b><span class="subtext">'+new Date(t.issued_at).toLocaleString('ru-RU')+'</span></td><td>'+esc(t.route_name||'—')+'</td><td>'+esc(t.from_stop)+' → '+esc(t.to_stop)+'</td><td>'+esc(t.fare_type)+'</td><td>'+esc(t.payment_method==='card'?'Карта':'Наличные')+'</td><td><b>'+money(t.amount)+'</b><button class="table-action" data-archive-ticket="'+t.ticket_number+'">Удалить</button></td></tr>').join('')+'</tbody></table>':'<div class="empty-state">Проданных билетов пока нет</div>';
}
function cashShiftReceipt(shift,rows){
 const tickets=(rows||[]).filter(t=>!t.archived_at),cash=tickets.filter(t=>t.payment_method==='cash').reduce((n,t)=>n+Number(t.amount||0),0),card=tickets.filter(t=>t.payment_method==='card').reduce((n,t)=>n+Number(t.amount||0),0),total=cash+card,opening=Number(shift?.opening_cash||0),closing=Number(shift?.closing_cash||0),expected=opening+cash,diff=closing-expected;
 const stamp=v=>v?new Date(v).toLocaleString('ru-RU'):'—',line='--------------------------------';
 return ['КОНДУКТОР','КАССОВЫЙ ОТЧЁТ · ЗАКРЫТИЕ СМЕНЫ',line,'СМЕНА: '+String(shift?.id||'').slice(-12),'ОТКРЫТА: '+stamp(shift?.started_at||shift?.created_at),'ЗАКРЫТА: '+stamp(shift?.ended_at),line,'ПРОДАНО БИЛЕТОВ: '+tickets.length,'НАЛИЧНЫЕ: '+money(cash),'КАРТА: '+money(card),'ОБЩАЯ ВЫРУЧКА: '+money(total),line,'РАЗМЕН В НАЧАЛЕ: '+money(opening),'ОЖИДАЕМО В КАССЕ: '+money(expected),'ФАКТИЧЕСКИ В КАССЕ: '+money(closing),'РАЗНИЦА: '+(diff>=0?'+':'')+money(diff),line,'ОТЧЁТ ТОЛЬКО ЗА ЭТУ СМЕНУ'].join(String.fromCharCode(10));
}
function cashShiftXReceipt(shift,rows){
 const tickets=(rows||[]).filter(t=>!t.archived_at),cash=tickets.filter(t=>t.payment_method==='cash').reduce((n,t)=>n+Number(t.amount||0),0),card=tickets.filter(t=>t.payment_method==='card').reduce((n,t)=>n+Number(t.amount||0),0),total=cash+card,opening=Number(shift?.opening_cash||0),expected=opening+cash;
 const stamp=v=>v?new Date(v).toLocaleString('ru-RU'):'—',line='--------------------------------';
 return ['КОНДУКТОР','X-ОТЧЁТ · ТЕКУЩАЯ СМЕНА',line,'СМЕНА: '+String(shift?.id||'').slice(-12),'ОТКРЫТА: '+stamp(shift?.started_at||shift?.created_at),'СТАТУС: ОТКРЫТА',line,'ПРОДАНО БИЛЕТОВ: '+tickets.length,'НАЛИЧНЫЕ: '+money(cash),'КАРТА: '+money(card),'ОБЩАЯ ВЫРУЧКА: '+money(total),line,'РАЗМЕН В НАЧАЛЕ: '+money(opening),'ОЖИДАЕМО НАЛИЧНЫХ: '+money(expected),line,'КОНТРОЛЬНЫЙ ОТЧЁТ · СМЕНА НЕ ЗАКРЫТА'].join(String.fromCharCode(10));
}
async function openCashShift(){if(currentCashShift){toast('Кассовая смена уже открыта');return null}const q=await client.from('conductor_cash_shifts').insert({id:uid('cash'),status:'open',opening_cash:Math.max(0,Number($('cashOpening').value)||0)}).select().single();if(q.error){toast('Не удалось открыть кассу: '+q.error.message,'error');return null}currentCashShift=q.data;db.cashShifts.unshift(q.data);renderInfo();renderStats();toast('Кассовая смена открыта отдельно','success');return {opened:true,shift:q.data}}
async function closeCashShift(){if(!currentCashShift)return null;const closingShift=currentCashShift,rows=db.tickets.filter(t=>!t.archived_at&&t.cash_shift_id===closingShift.id),endedAt=new Date().toISOString(),closingCash=Math.max(0,Number($('cashClosing').value)||0);const q=await client.from('conductor_cash_shifts').update({status:'closed',ended_at:endedAt,closing_cash:closingCash}).eq('id',closingShift.id).select().single();if(q.error){toast('Не удалось закрыть кассу: '+q.error.message,'error');return null}db.cashShifts=db.cashShifts.map(x=>x.id===q.data.id?q.data:x);const report=cashShiftReceipt(q.data,rows);currentCashShift=null;renderInfo();renderStats();toast('Кассовая смена закрыта · отчёт готов на чековой ленте','success');window.dispatchEvent(new CustomEvent('conductor:cash-shift-closed',{detail:{text:report,shift:q.data}}));return {closed:true,shift:q.data,report}}
function updateRouteSummary(){const el=$('liveRouteSummary');if(!el)return;const r=db.routes.find(x=>x.id===$('liveRoute')?.value);if(!r){el.textContent='Выбери маршрут — появятся начальная, конечная и все промежуточные остановки';return}const a=Number($('liveCurrentStop').value||0),b=Number($('liveEndStop').value||r.stops.length-1);el.innerHTML='<b>Маршрут '+esc(r.name)+'</b><p>Начальная остановка маршрута: '+esc(r.stops[0])+'</p><p>Конечная остановка маршрута: '+esc(r.stops[r.stops.length-1])+'</p><p>Текущая отправная точка: '+esc(r.stops[a]||r.stops[0])+'</p><p>Окончание рейса: '+esc(r.stops[b]||r.stops[r.stops.length-1])+'</p><small>Весь путь: '+r.stops.map((x,i)=>(i+1)+'. '+esc(x)).join(' → ')+'</small>'}
function syncTripStops(){
 const r=db.routes.find(x=>x.id===$('liveRoute')?.value&&!x.archived_at);if(!r)return;
 for(const id of ['liveCurrentStop','liveEndStop']){const el=$(id);if(el)el.innerHTML=r.stops.map((s,i)=>'<option value="'+i+'">'+esc(s)+'</option>').join('')}
 if(currentShift){$('liveCurrentStop').value=String(currentShift.current_stop_index||0);$('liveEndStop').value=String(currentShift.end_stop_index??r.stops.length-1)}updateRouteSummary();
}
function renderHistory(){
 const rows=[...db.shifts].sort((a,b)=>new Date(b.started_at)-new Date(a.started_at)).slice(0,20);
 $('shiftHistory').innerHTML=rows.length?'<div class="table-wrap"><table><thead><tr><th>Маршрут</th><th>Состав</th><th>Игровое время</th><th>Статус</th><th>Начало</th></tr></thead><tbody>'+rows.map(s=>{const r=db.routes.find(x=>x.id===s.route_id),v=db.vehicles.find(x=>x.id===s.vehicle_id);return '<tr><td>'+esc(r?.name||'—')+'</td><td>'+esc(v?.number||(s.vehicle_label||'—'))+'</td><td>'+esc(s.game_time||'—')+'</td><td><span class="status-tag '+(s.status==='open'?'active':'')+'">'+(s.status==='open'?'Открыт':'Завершён')+'</span></td><td>'+new Date(s.started_at).toLocaleString('ru-RU')+'</td></tr>'}).join('')+'</tbody></table></div>':'<div class="empty-state">Рейсов пока нет</div>';
}
function isReceiptSale(t){return !!t&&(String(t.route_name||'').startsWith('Быстрый талон ')||t.route_name==='Талон по своей цене')}
function renderTicket(t){if(!t)return;lastTicket=t;renderLatestTicket(t);if(isReceiptSale(t)){$('ticketPreview').innerHTML='<b>ОПЛАЧЕНО · ЧЕК № '+esc(t.ticket_number)+'</b>';return}const universal=t.route_name==='Универсальный талон',custom=t.route_name==='Талон по своей цене';$('ticketPreview').innerHTML='<b>'+(universal?'УНИВЕРСАЛЬНЫЙ ТАЛОН № ':custom?'ТАЛОН № ':'БИЛЕТ № ')+esc(t.ticket_number)+'</b>'+(universal?'<span>Действителен для поездки</span>':custom?'<span>Талон по установленной стоимости</span>':'<span>От: '+esc(t.from_stop)+'</span><span>До: '+esc(t.to_stop)+'</span>')+'<strong>'+money(t.amount)+'</strong>'}
function centerTicketText(value,width=30){const s=String(value||'');return s.length>=width?s:' '.repeat(Math.floor((width-s.length)/2))+s}
function latestTicketCopyText(t=lastTicket){
 if(!t)return '';
 if(isReceiptSale(t)){const d=new Date(t.issued_at||Date.now()),date=d.toLocaleDateString('ru-RU'),time=d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'});return ['ОПЛАЧЕНО','ЧЕК № '+t.ticket_number,'ДАТА: '+date,'ВРЕМЯ: '+time].join('\\n')}
 const universal=t.route_name==='Универсальный талон',custom=t.route_name==='Талон по своей цене';
 const title=universal?'УНИВЕРСАЛЬНЫЙ ТАЛОН':custom?'ТАЛОН':'БИЛЕТ';
 const org='КОНДУКТОР';
 const amount=Number(t.amount||0).toFixed(2);
 const lines=[centerTicketText(org),centerTicketText(title+' № '+t.ticket_number),'------------------------------'];
 if(!universal&&!custom){
  if(t.route_name)lines.push('Маршрут: '+t.route_name);
  lines.push((t.from_stop||'—')+' → '+(t.to_stop||'—'));
 }else lines.push(universal?'Действителен для поездки':'Талон по своей цене');
 if(t.fare_type)lines.push('Тариф: '+t.fare_type);
 lines.push('СУММА: '+amount+' BYN','------------------------------',t.issued_at?new Date(t.issued_at).toLocaleString('ru-RU'):new Date().toLocaleString('ru-RU'));
 return lines.join('\n');
}
function renderLatestTicket(t=lastTicket){
 const content=$('latestTicketContent'),copy=$('copyLatestTicket');if(!content)return;
 if(!t){content.innerHTML='<div class="empty-state">После покупки билет появится здесь автоматически.</div>';if(copy)copy.disabled=true;return}
 content.innerHTML='<pre class="mini-ticket-preview">'+esc(latestTicketCopyText(t))+'</pre>';
 if(copy)copy.disabled=false;
}
async function copyLatestTicket(){
 if(!lastTicket){toast('Пока нет купленного билета','error');return}
 const value=latestTicketCopyText(lastTicket);
 try{
  if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(value);
  else{const field=document.createElement('textarea');field.value=value;field.style.position='fixed';field.style.opacity='0';document.body.appendChild(field);field.select();const ok=document.execCommand('copy');field.remove();if(!ok)throw new Error('Браузер не разрешил копирование')}
  toast('Короткий билет скопирован — вставь его в Fun Print','success');
 }catch(e){toast('Не удалось скопировать билет: '+(e.message||'ошибка буфера обмена'),'error')}
}
function ticketPrint(tickets){
 const list=(Array.isArray(tickets)?tickets:[tickets]).filter(Boolean);if(!list.length){toast('Сначала продай билет');return}
 let root=document.getElementById('ticketPrintRoot');if(root)root.remove();root=document.createElement('div');root.id='ticketPrintRoot';
 root.innerHTML=list.map(t=>{const universal=t.route_name==='Универсальный талон',custom=t.route_name==='Талон по своей цене';return '<div class="ticket-paper printable"><b>'+(universal?'УНИВЕРСАЛЬНЫЙ ТАЛОН № ':custom?'ТАЛОН № ':'БИЛЕТ № ')+esc(t.ticket_number)+'</b>'+(universal?'<span>Действителен для поездки</span>':custom?'<span>Талон по установленной стоимости</span>':'<span>От: '+esc(t.from_stop)+'</span><span>До: '+esc(t.to_stop)+'</span>')+'<strong>'+money(t.amount)+'</strong></div>'}).join('');
 document.body.appendChild(root);document.body.classList.add('print-ticket');window.print();
 window.onafterprint=()=>{document.body.classList.remove('print-ticket');root.remove()};
}
function showPhoneQr(){
 const base=location.href.split('?')[0].replace('index.html','').replace(/#.*$/,'');
 const url=base+'pay.html';
 showModal('<p class="eyebrow">ПОСТОЯННЫЙ QR-КОД</p><h2>Покупка билета на телефоне</h2><p class="hint">Этот QR-код не меняется при открытии и закрытии кассовых смен. Страница покупки откроется в любое время. Для оформления билета касса и рейс должны быть активны.</p><div id="phoneQr" class="phone-qr"></div><p class="hint">'+esc(url)+'</p>');
 new QRCode($('phoneQr'),{text:url,width:220,height:220,correctLevel:QRCode.CorrectLevel.M});
}
function decodeCatalogQr(canvas){const ctx=canvas.getContext('2d',{willReadFrequently:true}),w=canvas.width,h=canvas.height;if(!w||!h)return null;const image=ctx.getImageData(0,0,w,h);if(window.jsQR){try{const q=window.jsQR(image.data,w,h,{inversionAttempts:'attemptBoth'});if(q?.data)return q.data}catch(e){console.warn('jsQR decode:',e)}}const Z=window.ZXing;if(!Z)return null;const hints=new Map();const formats=['QR_CODE','EAN_13','EAN_8','UPC_A','UPC_E','CODE_128','CODE_39','CODE_93','ITF','CODABAR','DATA_MATRIX','PDF_417','AZTEC'].map(k=>Z.BarcodeFormat?.[k]).filter(Boolean);if(Z.DecodeHintType?.POSSIBLE_FORMATS)hints.set(Z.DecodeHintType.POSSIBLE_FORMATS,formats);if(Z.DecodeHintType?.TRY_HARDER)hints.set(Z.DecodeHintType.TRY_HARDER,true);if(Z.DecodeHintType?.ALSO_INVERTED)hints.set(Z.DecodeHintType.ALSO_INVERTED,true);const reader=new Z.MultiFormatReader();reader.setHints(hints);for(const B of [Z.HybridBinarizer,Z.GlobalHistogramBinarizer]){try{const source=new Z.RGBLuminanceSource(image.data,w,h),bitmap=new Z.BinaryBitmap(new B(source)),result=reader.decode(bitmap);if(result)return result.getText()}catch(e){try{reader.reset()}catch(_){}}}reader.reset();return null}
async function lookupCatalogProduct(code){try{const q=await client.from('kuarkod_state').select('products').eq('id','main').maybeSingle();if(q.error)throw q.error;const products=Array.isArray(q.data?.products)?q.data.products:[];const normalized=String(code||'').trim().toLowerCase();const product=products.find(p=>Array.isArray(p.codes)&&p.codes.some(c=>String(c?.v||'').trim().toLowerCase()===normalized));if(!product){toast('Этот QR-код не найден среди товаров сайта QR','error');return}const price=Number(product.price);if(!Number.isFinite(price)||price<=0){toast('У товара в QR-каталоге не указана корректная цена','error');return}if($('view-cash-beta')?.classList.contains('active')){window.dispatchEvent(new CustomEvent('conductor:qr-product-found',{detail:{productCode:code,name:product.name||'Товар QR',price:Number(price.toFixed(2))}}));return}openVoucherPayment({valid:true,product,productCode:code,name:product.name||'Товар QR',qty:1,per:Number(price.toFixed(2)),total:Number(price.toFixed(2)),stops:1,mult:1})}catch(e){console.error('QR catalog lookup:',e);toast('Не удалось получить товар из QR-каталога: '+(e.message||'ошибка'),'error')}}
async function openCatalogScanner(){if(!currentCashShift){toast('Сначала открой кассовую смену','error');return}if(!window.ZXing){toast('Модуль QR-сканирования не загрузился. Обнови страницу','error');return}if(!navigator.mediaDevices?.getUserMedia){toast('Камера недоступна. Открой сайт по HTTPS и разреши доступ к камере','error');return}showModal('<p class="eyebrow">КАТАЛОГ САЙТА QR</p><h2>Сканирование товара</h2><p class="hint">Наведи камеру на QR-код товара из каталога. После распознавания откроется оплата.</p><div style="position:relative;overflow:hidden;border-radius:16px;background:#10141c;min-height:220px"><video id="catalogQrVideo" playsinline muted autoplay style="display:block;width:100%;max-height:60vh;object-fit:cover"></video><div style="position:absolute;inset:18% 12%;border:2px solid #c9f73a;border-radius:14px;pointer-events:none"></div></div><p id="catalogQrStatus" class="hint">Запрашиваем камеру…</p><div class="modal-actions"><button id="catalogQrClose" class="secondary-btn" type="button">Отмена</button></div>');$('catalogQrClose').onclick=closeModal;try{productScannerStream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}});const video=$('catalogQrVideo');if(!video){stopProductScanner();return}video.srcObject=productScannerStream;await video.play();const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});$('catalogQrStatus').textContent='Камера включена. Наведи QR-код в рамку.';const scan=()=>{if(!productScannerStream||!video.isConnected)return;if(video.readyState>=2&&video.videoWidth>0&&video.videoHeight>0&&!productScannerBusy){const scale=Math.min(1,1600/video.videoWidth);canvas.width=Math.max(1,Math.round(video.videoWidth*scale));canvas.height=Math.max(1,Math.round(video.videoHeight*scale));ctx.drawImage(video,0,0,canvas.width,canvas.height);const value=decodeCatalogQr(canvas);if(value){productScannerBusy=true;stopProductScanner();closeModal();lookupCatalogProduct(value);return}}productScannerFrame=requestAnimationFrame(scan)};productScannerFrame=requestAnimationFrame(scan)}catch(e){stopProductScanner();closeModal();console.error('Camera error:',e);toast('Не удалось открыть камеру: '+(e.message||'проверь разрешение камеры'),'error')}}
function openUniversalVoucher(){
 if(!currentCashShift){toast('Сначала открой кассовую смену в разделе «Касса»','error');return}
 const rawQty=prompt('Сколько универсальных талонов продать?','1');if(rawQty===null)return;const qty=Number(rawQty);if(!Number.isInteger(qty)||qty<1||qty>100){toast('Укажи целое количество от 1 до 100','error');return}
 const x={valid:true,universal:true,r:{id:null,name:'Универсальный талон',stops:['Универсальный талон','Универсальный талон']},a:0,b:1,stops:1,mult:1,per:1.33,qty,total:Number((1.33*qty).toFixed(2)),name:'Универсальный талон'};
 openVoucherPayment(x);
}
function openCashPaymentModal(x,title,details,hint){
 const quick=[1,2,5,10,20,50];
 showModal('<p class="eyebrow">КАССОВЫЙ АППАРАТ · НАЛИЧНЫЕ</p><h2>'+esc(title)+'</h2><div class="payment-total">'+money(x.total)+'</div>'+details+'<label class="field"><span>Получено от пассажира (BYN)</span><input id="cashReceived" type="text" inputmode="decimal" autocomplete="off" value="'+Number(x.total).toFixed(2).replace('.',',')+'"></label><div class="quick-cash">'+quick.map(n=>'<button type="button" data-cash="'+n+'">'+n+' BYN</button>').join('')+'</div><div class="fare-summary"><div><small>К оплате</small><b>'+money(x.total)+'</b></div><div><small>Получено</small><b id="receivedValue">'+money(x.total)+'</b></div><div class="sum"><small>Сдача</small><b id="changeValue">0,00 BYN</b></div></div><div class="modal-actions"><button id="payCash" class="primary-btn">ПРИНЯТЬ НАЛИЧНЫЕ И ВЫДАТЬ БИЛЕТ</button></div><p class="hint">'+hint+'</p>');
 const input=$('cashReceived'),cents=value=>Math.round(Number(String(value||'0').trim().replace(',','.'))*100);
 const update=()=>{const received=Math.max(0,cents(input.value));$('receivedValue').textContent=money(received/100);$('changeValue').textContent=money(Math.max(0,received-Math.round(x.total*100))/100)};
 input.addEventListener('input',update);
 document.querySelectorAll('[data-cash]').forEach(button=>button.addEventListener('click',()=>{input.value=Number(button.dataset.cash).toFixed(2).replace('.',',');update()}));
 $('payCash').onclick=()=>{const receivedCents=cents(input.value),totalCents=Math.round(x.total*100);if(receivedCents<totalCents){toast('Полученной суммы недостаточно. Введи сумму не меньше стоимости билета.','error');input.focus();return}completeSale(x,'cash',receivedCents/100,null)};
}
function openVoucherPayment(x){
 const details='<div class="trip-info"><div><small>Тип</small><b>'+esc(x.name)+'</b></div><div><small>Количество</small><b>'+x.qty+' шт.</b></div><div><small>Цена за штуку</small><b>'+money(x.per)+'</b></div></div>';
 const hint=x.universal?'Универсальный талон не привязан к маршруту и остановкам.':x.product?'Товар распознан через QR-каталог. После приёма наличных продажа запишется в кассовую смену.':'Стоимость талона введена вручную.';
 openCashPaymentModal(x,x.name,details,hint);
}
async function openPayment(){
 if(!currentCashShift){toast('Сначала открой кассовую смену в разделе «Касса»','error');return}
 const x=updateFare();if(!x.valid){toast('Выбери маршрут и остановку назначения','error');return}
 if(currentShift&&currentShift.route_id!==x.r.id){await assignShiftRoute(x.r.id);if(currentShift.route_id!==x.r.id)return}
 const fareName=x.mult===.5?'Льготный':x.mult===.75?'Школьный':'Полный';
 const details='<div class="trip-info"><div><small>Маршрут</small><b>'+esc(x.r.name)+'</b></div><div><small>Путь</small><b>'+esc(x.r.stops[x.a])+' → '+esc(x.r.stops[x.b])+'</b></div><div><small>Тариф · количество</small><b>'+fareName+' · '+x.qty+'</b></div></div>';
 openCashPaymentModal(x,'Оплата билета',details,'Только наличные. Сдача рассчитывается автоматически.');
}
async function completeSale(x,method,received,cardId){
 const betaMode=!!window.__betaPaymentActive;const button=betaMode?{disabled:false,textContent:''}:(method==='cash'?$ ('payCash'):$ ('payCard'));button.disabled=true;button.textContent='Проверка оплаты…';
 try{
  const fareName=x.product?(String(x.product.name||'').trim()||'Талон'):x.mult===.5?'Льготный':x.mult===.75?'Школьный':'Полный';
  const standalone=!!(x.universal||x.custom||x.product);
  const rows=Array.from({length:x.qty},()=>({shift_id:currentShift?.id||null,cash_shift_id:currentCashShift.id,route_id:standalone?null:x.r.id,route_name:standalone?x.name:x.r.name,from_stop:standalone?x.name:x.r.stops[x.a],to_stop:standalone?x.name:x.r.stops[x.b],stop_count:standalone?1:x.stops,fare_type:fareName,fare_multiplier:x.mult,fare_per_stop:x.per,amount:Number((x.total/x.qty).toFixed(2)),payment_method:method,cash_received:method==='cash'?received/x.qty:x.total/x.qty,change_due:method==='cash'?Math.max(0,received-x.total)/x.qty:0,game_time:formatGameDateTime(getGameClockMs()),card_id:cardId}));
  let data;
  if(method==='card'){
   const charge=await client.rpc('conductor_charge_virtual_card',{p_card_id:cardId,p_ticket_rows:rows});
   if(charge.error)throw charge.error;
   if(!charge.data?.ok)throw new Error('Недостаточно средств на виртуальной карте');
   data=charge.data.tickets;
   const [refreshed,history]=await Promise.all([
    client.from('conductor_cards').select('*').eq('id',cardId).single(),
    client.from('conductor_card_transactions').select('*').eq('card_id',cardId).order('created_at',{ascending:false}).limit(200)
   ]);
   if(!refreshed.error)db.cards=db.cards.map(c=>c.id===cardId?refreshed.data:c);
   if(!history.error)db.cardTransactions=db.cardTransactions.filter(t=>t.card_id!==cardId).concat(history.data||[]);
  }else{
   const q=await client.from('conductor_tickets').insert(rows).select('*');if(q.error)throw q.error;data=q.data;
  }
  db.tickets.push(...data);lastTickets=data;renderTicket((betaMode&&isReceiptSale(data[0]))?data[0]:data[data.length-1]);  try{const receiptText=latestTicketCopyText(data[data.length-1]);if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(receiptText);else{const field=document.createElement('textarea');field.value=receiptText;field.style.position='fixed';field.style.opacity='0';document.body.appendChild(field);field.select();document.execCommand('copy');field.remove()}}catch(copyError){console.warn('Автокопирование чека недоступно:',copyError)}
  const receiptRecord=(betaMode&&isReceiptSale(data[0]))?data[0]:data[data.length-1];window.dispatchEvent(new CustomEvent('conductor:ticket-issued',{detail:{ticket:receiptRecord,text:latestTicketCopyText(receiptRecord)}}));
if(betaMode){window.__betaPaymentActive=false;betaPaymentTicket=null}else closeModal();renderStats();if($('view-database')?.classList.contains('active')&&$('db-tickets')?.classList.contains('active'))renderTickets();if(method==='card')renderCards();
  toast(betaMode&&isReceiptSale(data[0])?'Оплачено · чек № '+data[0].ticket_number:method==='card'?'Оплата прошла · билет № '+data[0].ticket_number:'Оплата принята · билет № '+data[0].ticket_number,'success');
 }catch(e){console.error(e);button.disabled=false;button.textContent=betaMode?(method==='cash'?'НАЛИЧНЫЕ':'КАРТА'):(method==='cash'?'Наличными':'Оплатить картой');toast('Оплата не прошла: '+(e.message||'ошибка базы'),'error');if(betaMode)window.dispatchEvent(new CustomEvent('conductor:ticket-payment-error',{detail:{message:e.message||'Ошибка оплаты'}}));return false}
 return true;
}
function openVehicleEditor(v){
 const edit=!!v;
 showModal('<p class="eyebrow">АВТОБУСНЫЙ ПАРК · ТВЕРЬ</p><h2>'+(edit?'Изменить состав':'Добавить подвижной состав')+'</h2><div class="field-grid"><label class="field"><span>Бортовой номер</span><input id="vNumber" value="'+esc(v?.number||'')+'"></label><label class="field"><span>Модель</span><input id="vModel" value="'+esc(v?.model||'')+'"></label><label class="field"><span>Дата постройки</span><input id="vDate" type="date" value="'+esc(v?.build_date||'')+'"></label><label class="field full"><span>Статус</span><select id="vStatus">'+statusOptions.filter(s=>s!=='На рейсе'||v?.status==='На рейсе').map(s=>'<option '+(s===(v?.status||'В эксплуатации')?'selected':'')+'>'+s+'</option>').join('')+'</select></label><label class="field full"><span>Бригадные маршруты (через запятую)</span><input id="vRoutes" value="'+esc((v?.routes||[]).join(', '))+'"></label><label class="field full"><span>Примечание</span><input id="vNote" value="'+esc(v?.note||'')+'"></label></div><div class="modal-actions"><button id="saveVehicle" class="primary-btn">Сохранить</button></div>');
 $('saveVehicle').onclick=async()=>{const payload={number:$('vNumber').value.trim(),model:$('vModel').value.trim(),city:'Тверь',status:$('vStatus').value,build_date:$('vDate').value||null,routes:$('vRoutes').value.split(',').map(s=>s.trim()).filter(Boolean),note:$('vNote').value.trim()};if(!payload.number||!payload.model){toast('Заполни номер и модель','error');return}try{const q=edit?await client.from('conductor_vehicles').update(payload).eq('id',v.id).select().single():await client.from('conductor_vehicles').insert({...payload,id:uid('vehicle'),previous_status:payload.status}).select().single();if(q.error)throw q.error;if(edit)db.vehicles=db.vehicles.map(x=>x.id===v.id?q.data:x);else db.vehicles.push(q.data);closeModal();renderAll();toast('Подвижной состав сохранён','success')}catch(e){toast('Ошибка сохранения: '+e.message,'error')}};
}
function openRouteEditor(r){
 const edit=!!r,suffix=' (обратный)',pairId=r?.pair_id||null;
 const other=edit&&pairId?db.routes.find(x=>x.id!==r.id&&x.pair_id===pairId&&!x.archived_at):null;
 const isReturn=!!(r&&(r.direction==='return'||String(r.name||'').toLowerCase().endsWith(suffix)));
 const baseName=(r?.name||'').replace(/\s*\(обратный\)$/i,'').trim();
 const primaryStops=(r?.stops||[]),reverseStops=other?.stops||(r?[...primaryStops].reverse():[]);
 const hasReverse=!!other,defaultFare=Number(r?.fare_per_stop??.5),primaryDirection=isReturn?'02':'01',reverseDirection=isReturn?'01':'02';
 const initialPrimary=Array.isArray(r?.segment_fares)&&r.segment_fares.length===Math.max(0,primaryStops.length-1)?r.segment_fares:primaryStops.slice(1).map(()=>defaultFare);
 const initialReverse=Array.isArray(other?.segment_fares)&&other.segment_fares.length===Math.max(0,reverseStops.length-1)?other.segment_fares:[...initialPrimary].reverse();
 showModal(
  '<p class="eyebrow">МАРШРУТНАЯ СЕТЬ</p><h2>'+(edit?'Изменить маршрут':'Новый маршрут')+'</h2>'+
  '<div class="field-grid"><label class="field full"><span>Номер маршрута</span><input id="rName" value="'+esc(baseName)+'"></label>'+
  '<label class="field full"><span>Остановки направления '+primaryDirection+' — по порядку, каждая с новой строки</span><textarea id="rStops" rows="8" placeholder="Вокзал; Центр; Парк">'+esc(primaryStops.join('\n'))+'</textarea></label></div>'+
  '<div class="route-segment-editor"><div class="route-segment-head"><b>Цены перегонов · направление '+primaryDirection+'</b><button type="button" id="rRefreshSegments" class="secondary-btn">Обновить остановки</button></div><div id="rSegments"></div></div>'+
  '<div class="route-reverse-option" style="margin-top:14px;padding:13px;border:1px solid var(--line,#dce5f2);border-radius:14px">'+
  '<label style="display:flex;align-items:center;gap:9px;font-weight:700"><input id="rCreateReverse" type="checkbox" '+(hasReverse?'checked':'')+'> Использовать направление '+reverseDirection+'</label>'+
  '<div id="rReverseEditor" style="margin-top:12px;'+(hasReverse?'':'display:none')+'"><label class="field full"><span>Остановки направления '+reverseDirection+' — по порядку</span><textarea id="rReverseStops" rows="8" placeholder="Парк; Центр; Вокзал">'+esc(reverseStops.join('\n'))+'</textarea></label>'+
  '<div class="route-segment-editor"><div class="route-segment-head"><b>Цены перегонов · направление '+reverseDirection+'</b><span style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" id="rMirrorReverseSegments" class="secondary-btn">Зеркально перенести цены</button><button type="button" id="rRefreshReverseSegments" class="secondary-btn">Обновить остановки</button></span></div><div id="rReverseSegments"></div></div></div></div>'+
  '<p class="hint">Цена задаётся отдельно для каждого перегона между соседними остановками. Стоимость поездки складывается из всех перегонов между посадкой и высадкой.</p>'+
  '<div class="modal-actions" style="display:flex;gap:8px;flex-wrap:wrap"><button id="saveRouteOnly" class="secondary-btn">Сохранить маршрут</button><button id="saveRoutePair" class="primary-btn">Сохранить маршрут и оба направления</button></div>'
 );
 const reverseToggle=$('rCreateReverse'),reverseEditor=$('rReverseEditor');
 const renderSegmentRows=(target,stops,fares)=>{const el=$(target);if(!el)return;el.innerHTML=stops.length>1?stops.slice(0,-1).map((stop,i)=>'<div class="route-segment-row"><span><small>'+String(i+1).padStart(2,'0')+' → '+String(i+2).padStart(2,'0')+'</small><b>'+esc(stop)+'</b><small>'+esc(stops[i+1])+'</small></span><label><input type="number" min="0" step=".01" inputmode="decimal" data-segment-fare value="'+Number(fares[i]??defaultFare).toFixed(2)+'"> BYN</label></div>').join(''):'<p class="hint">Добавь минимум две остановки.</p>'};
 const readFares=target=>[...$(target).querySelectorAll('[data-segment-fare]')].map(x=>Math.max(0,Number(String(x.value).replace(',','.'))||0));
 const normalizeStop=s=>String(s||'').toLocaleLowerCase('ru').replace(/[ё]/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 function mirroredFares(sourceStops,sourceFares,targetStops,currentFares){const result=targetStops.slice(0,-1).map((_,i)=>Number(currentFares[i]??defaultFare));const edges=new Map();sourceStops.slice(0,-1).forEach((from,i)=>{const key=normalizeStop(sourceStops[i+1])+'→'+normalizeStop(from);if(!edges.has(key))edges.set(key,[]);edges.get(key).push(Number(sourceFares[i]??defaultFare))});targetStops.slice(0,-1).forEach((from,i)=>{const key=normalizeStop(from)+'→'+normalizeStop(targetStops[i+1]),matches=edges.get(key);if(matches?.length)result[i]=matches.shift()});if(sourceStops.length-1===targetStops.length-1&&result.every((v,i)=>v===Number(currentFares[i]??defaultFare)))return [...sourceFares].reverse();return result;}
 const parseStops=id=>$(id).value.split(/[;\n]+/).map(x=>x.trim()).filter(Boolean);
 renderSegmentRows('rSegments',primaryStops,initialPrimary);renderSegmentRows('rReverseSegments',reverseStops,initialReverse);
 $('rRefreshSegments').onclick=()=>renderSegmentRows('rSegments',parseStops('rStops'),readFares('rSegments'));
 $('rRefreshReverseSegments').onclick=()=>renderSegmentRows('rReverseSegments',parseStops('rReverseStops'),readFares('rReverseSegments'));
 $('rMirrorReverseSegments').onclick=()=>{const srcStops=parseStops('rStops'),dstStops=parseStops('rReverseStops'),srcFares=readFares('rSegments'),oldFares=readFares('rReverseSegments');if(srcFares.length!==srcStops.length-1||dstStops.length<2){toast('Сначала проверь остановки и цены основного направления','error');return}renderSegmentRows('rReverseSegments',dstStops,mirroredFares(srcStops,srcFares,dstStops,oldFares));toast('Цены перенесены зеркально по совпадающим перегонам','success')};
 reverseToggle.onchange=()=>{reverseEditor.style.display=reverseToggle.checked?'block':'none'};
 async function saveRoute(includeReverse){
  const stops=parseStops('rStops'),reverseList=parseStops('rReverseStops'),typedName=$('rName').value.trim(),name=typedName.replace(/\s*\(обратный\)$/i,'').trim();
  const primaryFares=readFares('rSegments'),reverseFares=readFares('rReverseSegments');
  if(!name||stops.length<2){toast('Укажи номер маршрута и минимум две остановки','error');return}
  if(primaryFares.length!==stops.length-1){toast('Нажми «Обновить остановки» для направления 01','error');return}
  if(includeReverse&&(!reverseToggle.checked||reverseList.length<2||reverseFares.length!==reverseList.length-1)){toast('Проверь остановки и нажми «Обновить остановки» для направления 02','error');return}
  const selectedDirection=isReturn?'return':'outbound',selectedName=selectedDirection==='return'?name+suffix:name;
  const oppositeDirection=selectedDirection==='return'?'outbound':'return',oppositeName=oppositeDirection==='return'?name+suffix:name;
  const average=fares=>fares.length?Number((fares.reduce((a,b)=>a+b,0)/fares.length).toFixed(2)):defaultFare;
  try{
   let savedRows=[],selectedId=r?.id||uid('route');
   const payload={id:selectedId,name:selectedName,city:r?.city||'Тверь',stops,segment_fares:primaryFares,fare_per_stop:average(primaryFares)};
   if(edit){
    if(includeReverse){
     const currentPairId=pairId||uid('route'),reverseId=other?.id||uid('route');
     const selectedRow={...payload,pair_id:currentPairId,direction:selectedDirection};
     const reverseRow={id:reverseId,pair_id:currentPairId,direction:oppositeDirection,name:oppositeName,city:payload.city,stops:reverseList,segment_fares:reverseFares,fare_per_stop:average(reverseFares)};
     const q=await client.from('conductor_routes').upsert([selectedRow,reverseRow],{onConflict:'id'}).select();if(q.error)throw q.error;savedRows=q.data||[];
    }else{
     const selectedRow={...payload,pair_id:pairId,direction:r?.direction||'outbound'};
     const q=await client.from('conductor_routes').update(selectedRow).eq('id',r.id).select();if(q.error)throw q.error;savedRows=q.data||[];
    }
   }else if(includeReverse){
    const newPairId=uid('route'),reverseId=uid('route');
    const rows=[{...payload,id:newPairId,pair_id:newPairId,direction:'outbound',name},{id:reverseId,pair_id:newPairId,direction:'return',name:name+suffix,city:payload.city,stops:reverseList,segment_fares:reverseFares,fare_per_stop:average(reverseFares)}];
    const q=await client.from('conductor_routes').insert(rows).select();if(q.error)throw q.error;savedRows=q.data||[];selectedId=newPairId;
   }else{
    const row={...payload,pair_id:null,direction:'outbound'};
    const q=await client.from('conductor_routes').insert(row).select();if(q.error)throw q.error;savedRows=q.data||[];
   }
   const savedIds=new Set(savedRows.map(x=>x.id));db.routes=db.routes.filter(x=>!savedIds.has(x.id));db.routes.push(...savedRows);
   if(currentShift&&savedRows.some(row=>row.id===currentShift.route_id)){
    const active=savedRows.find(row=>row.id===currentShift.route_id),max=active.stops.length-1,current=Math.max(0,Math.min(Number(currentShift.current_stop_index||0),max)),end=Math.max(current,Math.min(Number(currentShift.end_stop_index??max),max));
    const sync=await client.from('conductor_shifts').update({current_stop_index:current,end_stop_index:end}).eq('id',currentShift.id).select().single();if(sync.error)throw sync.error;currentShift=sync.data;db.shifts=db.shifts.map(x=>x.id===sync.data.id?sync.data:x);
   }
   closeModal();renderAll();if(!currentShift)$('saleRoute').value=selectedId;updateSaleStops();toast(includeReverse?'Маршрут и оба направления сохранены':'Маршрут сохранён','success');
  }catch(e){toast('Ошибка сохранения маршрута: '+(e.message||String(e)),'error')}
 }
 $('saveRouteOnly').onclick=()=>saveRoute(false);$('saveRoutePair').onclick=()=>saveRoute(true);
}
async function startShift(){
 if(currentShift){toast('Смена уже открыта');return}
 const vehicle=db.vehicles.find(v=>v.id===$('tripVehicle').value),manual=$('tripManualVehicle').value.trim(),selectedSchedule=db.schedules.find(x=>x.id===$('tripSchedule')?.value);
 if(!vehicle&&!manual){toast('Выбери автобус из базы или впиши его вручную','error');return}
 try{
  const payload={id:uid('shift'),route_id:null,vehicle_id:vehicle?.id||null,vehicle_label:vehicle?null:manual,game_time:formatGameTimeOnly(getGameClockMs()),status:'open',started_at:new Date().toISOString(),previous_vehicle_status:vehicle?.status||null,current_stop_index:0,end_stop_index:null,schedule_mode:selectedSchedule?'timetable':'simple',schedule_id:selectedSchedule?.id||null,arrival_time:null};
  const q=await client.from('conductor_shifts').insert(payload).select().single();if(q.error)throw q.error;
  if(vehicle){const upd=await client.from('conductor_vehicles').update({status:'На рейсе',previous_status:vehicle.status}).eq('id',vehicle.id).select().single();if(upd.error){await client.from('conductor_shifts').delete().eq('id',q.data.id);throw upd.error}Object.assign(vehicle,upd.data)}
  currentShift=q.data;db.shifts.unshift(q.data);renderAll();toast('Смена открыта. Теперь выбери маршрут.');
 }catch(e){toast('Не удалось открыть смену: '+e.message,'error')}
}
async function assignShiftRoute(routeId){
 if(!currentShift){toast('Сначала открой смену','error');return}
 const route=db.routes.find(r=>r.id===routeId&&!r.archived_at);if(!route){toast('Архивный или отсутствующий маршрут нельзя назначить','error');return}
 if(!Array.isArray(route.stops)||route.stops.length<2){toast('В маршруте недостаточно остановок','error');return}
 const current=currentShift.route_id===route.id?Math.max(0,Math.min(Number(currentShift.current_stop_index||0),route.stops.length-1)):0;
 const patch={route_id:route.id,current_stop_index:current,end_stop_index:route.stops.length-1};
 const q=await client.from('conductor_shifts').update(patch).eq('id',currentShift.id).select().single();
 if(q.error){toast('Не удалось назначить маршрут: '+q.error.message,'error');return}
 currentShift=q.data;db.shifts=db.shifts.map(s=>s.id===q.data.id?q.data:s);$('saleRoute').value=route.id;$('liveRoute').value=route.id;syncTripStops();updateSaleStops();renderInfo();renderHistory();toast('Маршрут '+cleanRouteDisplayName(route.name)+' · направление '+routeDirectionDisplay(route)+' назначен');
}
async function nextStop(){if(!currentShift){toast('Рейс не открыт','error');return}const route=activeTripRoute();if(!route||!Array.isArray(route.stops)){toast('Сначала назначь маршрут','error');return}const current=Number(currentShift.current_stop_index||0),end=Math.min(Number(currentShift.end_stop_index??route.stops.length-1),route.stops.length-1);if(current>=end){toast('Достигнута конечная остановка рейса','error');return}try{const next=current+1;const q=await client.from('conductor_shifts').update({current_stop_index:next}).eq('id',currentShift.id).eq('status','open').select().single();if(q.error)throw q.error;currentShift=q.data;db.shifts=db.shifts.map(s=>s.id===q.data.id?q.data:s);$('saleRoute').value=route.id;renderInfo();updateSaleStops();syncTripStops();renderHistory();toast('Следующая остановка: '+route.stops[next],'success')}catch(e){toast('Не удалось перейти к следующей остановке: '+e.message,'error')}}
function tripShiftReceipt(shift,route,tickets){const rows=(tickets||[]).filter(t=>!t.archived_at),cash=rows.filter(t=>t.payment_method==='cash').reduce((n,t)=>n+Number(t.amount||0),0),card=rows.filter(t=>t.payment_method==='card').reduce((n,t)=>n+Number(t.amount||0),0),total=cash+card,stamp=v=>v?new Date(v).toLocaleString('ru-RU'):'—',line='--------------------------------';return ['КАССА BELTAX · КСАТ-04','ОТЧЁТ ПО ПОЕЗДКЕ','МАРШРУТ: '+(route?.name||shift?.route_name||'—'),'АВТОБУС: '+(shift?.vehicle_label||'—'),'НАЧАЛО: '+stamp(shift?.started_at||shift?.created_at),'ОКОНЧАНИЕ: '+stamp(shift?.ended_at),line,'ПРОДАНО БИЛЕТОВ: '+rows.length,'НАЛИЧНЫЕ: '+money(cash),'КАРТА: '+money(card),'ОБЩАЯ ВЫРУЧКА: '+money(total),line,'ОТЧЁТ ЗА ЗАВЕРШЁННУЮ ПОЕЗДКУ'].join(String.fromCharCode(10))}
async function endShift(){
 if(!currentShift)return;
 try{
  const closingId=currentShift.id,route=activeTripRoute();const q=await client.rpc('conductor_close_shift',{p_shift_id:closingId});if(q.error)throw q.error;
  const closed=typeof q.data==='string'?JSON.parse(q.data):q.data;db.shifts=db.shifts.map(s=>s.id===closingId?closed:s);
  const vehicle=db.vehicles.find(v=>v.id===closed.vehicle_id);if(vehicle){vehicle.status=vehicle.previous_status||closed.previous_vehicle_status||'В эксплуатации';vehicle.previous_status=null}
  const tripTickets=db.tickets.filter(t=>!t.archived_at&&t.shift_id===closingId),tripReport=tripShiftReceipt(closed,route,tripTickets);
  currentShift=null;renderAll();window.dispatchEvent(new CustomEvent('conductor:trip-shift-closed',{detail:{text:tripReport,shift:closed}}));toast('Поездка завершена · отчёт напечатан на чековой ленте');
 }catch(e){toast('Ошибка завершения смены: '+e.message)}
}
function reverseScheduleBody(body){return String(body||'').split(/\r?\n/).filter(x=>x.trim()).reverse().map(line=>line.includes('\t')?line.split('\t')[0].trim():line.trim()).join('\n')}
function renderTripScheduleOptions(){const folder=$('tripScheduleFolder'),schedule=$('tripSchedule');if(!folder||!schedule)return;const folders=[...new Set(db.schedules.map(x=>x.folder))].sort((x,y)=>x.localeCompare(y,'ru',{numeric:true}));const keepFolder=currentShift?db.schedules.find(x=>x.id===currentShift.schedule_id)?.folder:folder.value;folder.innerHTML='<option value="">Без расписания</option>'+folders.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join('');if(keepFolder&&folders.includes(keepFolder))folder.value=keepFolder;const selectedFolder=folder.value;const rows=db.schedules.filter(x=>x.folder===selectedFolder);const keepId=currentShift?.schedule_id||schedule.value;schedule.innerHTML='<option value="">Выбери расписание</option>'+rows.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.title)+'</option>').join('');if(keepId&&rows.some(x=>x.id===keepId))schedule.value=keepId;folder.disabled=!!currentShift;schedule.disabled=!!currentShift}
function renderSchedules(){const folders=[...new Set(db.schedules.map(s=>s.folder))];$('scheduleFolders').innerHTML=folders.length?folders.map(f=>'<button class="schedule-folder '+(activeScheduleFolder===f?'active':'')+'" data-folder="'+esc(f)+'">'+esc(f)+'<small>'+db.schedules.filter(s=>s.folder===f).length+' расписаний</small></button>').join(''):'<div class="empty-state">Папок пока нет — создай первую</div>';const list=db.schedules.filter(s=>s.folder===activeScheduleFolder);$('scheduleEntries').innerHTML=activeScheduleFolder?'<div class="panel-head"><h2>Маршрут '+esc(activeScheduleFolder)+'</h2><button id="addScheduleText" class="primary-btn compact" type="button">＋ Добавить расписание</button></div>'+(list.length?list.map(x=>{const back=x.return_body||reverseScheduleBody(x.body);return '<article class="schedule-entry"><h3>'+esc(x.title)+'</h3><div class="schedule-direction-tabs"><button class="schedule-direction active" data-schedule-direction="'+esc(x.id)+'" data-direction="out">Туда →</button><button class="schedule-direction" data-schedule-direction="'+esc(x.id)+'" data-direction="back">← Обратно</button></div><pre data-schedule-view="'+esc(x.id)+'">'+esc(x.body)+'</pre><button class="table-action" data-edit-schedule="'+esc(x.id)+'">Изменить оба направления</button></article>'}).join(''):'<div class="empty-state">В этой папке пока нет расписаний</div>'):'<div class="empty-state">Выбери папку маршрута</div>';renderTripScheduleOptions()}
function editSchedule(x){const folder=activeScheduleFolder||x?.folder||'',back=x?.return_body||reverseScheduleBody(x?.body||'');showModal('<p class="eyebrow">РАСПИСАНИЕ В ОБЕ СТОРОНЫ</p><h2>'+(x?'Изменить расписание':'Новое расписание')+'</h2><div class="field-grid"><label class="field full"><span>Папка / маршрут</span><input id="scheduleFolder" value="'+esc(folder)+'"></label><label class="field full"><span>Название</span><input id="scheduleTitle" value="'+esc(x?.title||'')+'"></label><label class="field full"><span>Туда → (остановка и время каждой строкой)</span><textarea id="scheduleBody" rows="8">'+esc(x?.body||'')+'</textarea></label><label class="field full"><span>← Обратно (в обратном порядке, со своими временами)</span><textarea id="scheduleReturnBody" rows="8">'+esc(back)+'</textarea></label></div><p class="hint">Если обратное расписание оставить пустым, остановки будут автоматически развёрнуты в обратном порядке, а время можно будет заполнить отдельно.</p><div class="modal-actions"><button id="saveSchedule" class="primary-btn">Сохранить оба направления</button></div>');$('saveSchedule').onclick=async()=>{const body=$('scheduleBody').value,returnBody=$('scheduleReturnBody').value.trim()||reverseScheduleBody(body),p={folder:$('scheduleFolder').value.trim(),title:$('scheduleTitle').value.trim(),body,return_body:returnBody};if(!p.folder||!p.title){toast('Укажи папку и название','error');return}const q=x?await client.from('conductor_schedules').update(p).eq('id',x.id).select().single():await client.from('conductor_schedules').insert({...p,id:uid('schedule')}).select().single();if(q.error){toast('Ошибка расписания: '+q.error.message,'error');return}db.schedules=x?db.schedules.map(y=>y.id===x.id?q.data:y):[...db.schedules,q.data];activeScheduleFolder=p.folder;closeModal();renderSchedules();toast('Оба направления расписания сохранены','success')}}
function renderNews(){const el=$('newsList');if(!el)return;const rows=db.news.filter(n=>!n.archived_at);el.innerHTML=rows.length?rows.map(n=>'<article class="glass panel news-item">'+(n.image_url?'<img class="news-image" src="'+esc(n.image_url)+'" alt="'+esc(n.title)+'" loading="lazy">':'')+'<div class="eyebrow">'+esc(n.category)+' · '+new Date(n.published_at).toLocaleString('ru-RU')+'</div><h2>'+esc(n.title)+'</h2><p>'+esc(n.body).replace(/\n/g,'<br>')+'</p><button class="table-action" data-archive-news="'+esc(n.id)+'">В архив</button></article>').join(''):'<div class="empty-state">Городских новостей пока нет</div>'}
function editNews(){showModal('<p class="eyebrow">ГОРОДСКИЕ НОВОСТИ</p><h2>Новая новость</h2><div class="field-grid"><label class="field full"><span>Заголовок</span><input id="newsTitle" maxlength="160"></label><label class="field full"><span>Категория</span><input id="newsCategory" value="Город"></label><label class="field full"><span>Текст</span><textarea id="newsBody" rows="6"></textarea></label><label class="field full"><span>Фотография (JPG, PNG или WebP, до 8 МБ)</span><input id="newsImage" type="file" accept="image/jpeg,image/png,image/webp"></label><div class="field full"><img id="newsImagePreview" class="news-upload-preview" alt="Предпросмотр фотографии" hidden></div></div><div class="modal-actions"><button id="saveNews" class="primary-btn">Опубликовать</button></div>');let selectedImage=null;const imageInput=$('newsImage'),preview=$('newsImagePreview');imageInput.onchange=()=>{selectedImage=imageInput.files?.[0]||null;if(!selectedImage){preview.hidden=true;preview.removeAttribute('src');return}if(!/^image\/(jpeg|png|webp)$/.test(selectedImage.type)||selectedImage.size>8*1024*1024){toast('Выбери JPG, PNG или WebP размером до 8 МБ','error');imageInput.value='';selectedImage=null;preview.hidden=true;return}preview.src=URL.createObjectURL(selectedImage);preview.hidden=false};$('saveNews').onclick=async()=>{const p={id:uid('news'),title:$('newsTitle').value.trim(),category:$('newsCategory').value.trim()||'Город',body:$('newsBody').value.trim()};if(!p.title||!p.body){toast('Заполни заголовок и текст','error');return}if(selectedImage){const ext=selectedImage.type==='image/png'?'png':selectedImage.type==='image/webp'?'webp':'jpg',path=p.id+'/'+Date.now()+'.'+ext;const upload=await client.storage.from('news-images').upload(path,selectedImage,{contentType:selectedImage.type,upsert:false});if(upload.error){toast('Не удалось загрузить фото: '+upload.error.message,'error');return}p.image_url=client.storage.from('news-images').getPublicUrl(path).data.publicUrl}const q=await client.from('conductor_news').insert(p).select().single();if(q.error){toast('Ошибка публикации: '+q.error.message,'error');return}db.news.unshift(q.data);closeModal();renderNews();toast('Новость опубликована','success')}}
async function archiveRecord(table,id,key='id'){if(table==='conductor_routes'&&currentShift?.route_id===id){toast('Нельзя архивировать маршрут действующего рейса','error');return}if(!confirm('Переместить в архив? Запись можно будет восстановить.'))return;const q=await client.from(table).update({archived_at:new Date().toISOString()}).eq(key,id).select().single();if(q.error){toast('Ошибка архива: '+q.error.message,'error');return}await loadData();toast('Запись перемещена в архив','success')}
async function restoreRecord(table,id,key='id'){const q=await client.from(table).update({archived_at:null}).eq(key,id).select().single();if(q.error){toast('Ошибка восстановления: '+q.error.message,'error');return}await loadData();toast('Запись восстановлена','success')}
function renderArchive(){const el=$('archiveList');if(!el)return;const items=[...db.vehicles.filter(x=>x.archived_at).map(x=>({table:'conductor_vehicles',id:x.id,label:'Автобус '+x.number+' · '+x.model})),...db.routes.filter(x=>x.archived_at).map(x=>({table:'conductor_routes',id:x.id,label:'Маршрут '+x.name})),...db.tickets.filter(x=>x.archived_at).map(x=>({table:'conductor_tickets',id:String(x.ticket_number),label:'Билет №'+x.ticket_number})),...db.news.filter(x=>x.archived_at).map(x=>({table:'conductor_news',id:x.id,label:'Новость: '+x.title}))];el.innerHTML=items.length?items.map(x=>'<div class="archive-row"><span>'+esc(x.label)+'</span><button class="table-action" data-restore-table="'+x.table+'" data-restore-id="'+esc(x.id)+'" data-restore-key="'+(x.table==='conductor_tickets'?'ticket_number':'id')+'">Восстановить</button></div>').join(''):'<div class="empty-state">Архив пуст</div>'}
function renderAll(){renderRouteSelects();renderFleet();renderRoutes();renderCards();renderTickets();renderLatestTicket(lastTicket);renderHistory();renderSchedules();renderStats();renderTripRoutes();renderNews();renderArchive();}
async function fetchAllTickets(){const all=[];let start=0;const pageSize=1000;while(true){const q=await client.from('conductor_tickets').select('*').order('ticket_number',{ascending:false}).range(start,start+pageSize-1);if(q.error)throw q.error;const rows=q.data||[];all.push(...rows);if(rows.length<pageSize)break;start+=pageSize;}return all;}
async function loadData(){
 setCloud('Загрузка базы…','');
 const [r,v,s,t,sch,cards,cardTransactions,cs,news,gc,latest]=await Promise.all([
  client.from('conductor_routes').select('*').order('city').order('name'),
  client.from('conductor_vehicles').select('*').order('city').order('number'),
  client.from('conductor_shifts').select('*').order('started_at',{ascending:false}).limit(100),
  fetchAllTickets(),
  client.from('conductor_schedules').select('*').order('folder').order('title'),
  client.from('conductor_cards').select('*').order('holder'),
  client.from('conductor_card_transactions').select('*').order('created_at',{ascending:false}).limit(300),
  client.from('conductor_cash_shifts').select('*').order('started_at',{ascending:false}).limit(100),
  client.from('conductor_news').select('*').order('published_at',{ascending:false}).limit(200),
   client.from('conductor_game_clock').select('*').eq('id','main').maybeSingle(),
   client.from('conductor_tickets').select('*').eq('source','site').is('archived_at',null).order('ticket_number',{ascending:false}).limit(1).maybeSingle(),
  ]);
 for(const [label,x] of [['маршруты',r],['подвижной состав',v],['водительские смены',s],['расписания',sch],['виртуальные карты',cards],['история виртуального банка',cardTransactions],['кассовые смены',cs],['городские новости',news],['игровые часы',gc],['последний билет',latest]])if(x.error)throw new Error(label+': '+x.error.message+' · '+(x.error.code||'без кода'));
 db={routes:(r.data||[]).filter(x=>x.city==='Тверь'),vehicles:(v.data||[]).filter(x=>x.city==='Тверь'),shifts:s.data||[],tickets:t||[],schedules:sch.data||[],cards:cards.data||[],cardTransactions:cardTransactions.data||[],cashShifts:cs.data||[],news:news.data||[]};
 currentShift=db.shifts.find(s=>s.status==='open')||null;currentCashShift=db.cashShifts.find(s=>s.status==='open')||null;gameClockState=gc.data||null;lastTicket=latest.data||null;
 if(currentShift){const activeRoute=db.routes.find(r=>r.id===currentShift.route_id&&!r.archived_at);if(activeRoute){const max=activeRoute.stops.length-1,current=Math.max(0,Math.min(Number(currentShift.current_stop_index||0),max)),end=Math.max(current,Math.min(Number(currentShift.end_stop_index??max),max));if(current!==currentShift.current_stop_index||end!==currentShift.end_stop_index){const fixed=await client.from('conductor_shifts').update({current_stop_index:current,end_stop_index:end}).eq('id',currentShift.id).select().single();if(!fixed.error){currentShift=fixed.data;db.shifts=db.shifts.map(s=>s.id===fixed.data.id?fixed.data:s)}}}}
 setCloud('База синхронизирована','ok');renderAll();renderGameClock();
}
function refreshRealtimeRow(list,row,key){
 if(!row)return list;
 const index=list.findIndex(x=>String(x[key])===String(row[key]));
 if(index>=0){list[index]={...list[index],...row};return list}
 list.push(row);return list;
}
function handleRealtimePayload(payload){
 const table=payload.table,event=payload.eventType||payload.eventType||'';
 if(table==='conductor_tickets'){
  const row=payload.new&&Object.keys(payload.new).length?payload.new:null,old=payload.old||{};
  if(event==='DELETE'){db.tickets=db.tickets.filter(t=>String(t.ticket_number)!==String(old.ticket_number));}
  else if(row)refreshRealtimeRow(db.tickets,row,'ticket_number');
  if(row&&(!lastTicket||Number(row.ticket_number)>=Number(lastTicket.ticket_number))&&row.source==='site')renderTicket(row);
  renderStats();if($('view-database')?.classList.contains('active')&&$('db-tickets')?.classList.contains('active'))renderTickets();
  return;
 }
 if(table==='conductor_cash_shifts'){
  const row=payload.new&&Object.keys(payload.new).length?payload.new:null,old=payload.old||{};
  if(event==='DELETE')db.cashShifts=db.cashShifts.filter(x=>x.id!==old.id);
  else if(row)refreshRealtimeRow(db.cashShifts,row,'id');
  currentCashShift=db.cashShifts.find(x=>x.status==='open')||null;renderInfo();renderStats();return;
 }
 if(table==='conductor_game_clock'){if(payload.new&&Object.keys(payload.new).length)gameClockState=payload.new;renderGameClock();return}
 if(table==='conductor_shifts'){
  const row=payload.new&&Object.keys(payload.new).length?payload.new:null,old=payload.old||{};
  if(event==='DELETE')db.shifts=db.shifts.filter(x=>x.id!==old.id);else if(row)refreshRealtimeRow(db.shifts,row,'id');
  currentShift=db.shifts.find(x=>x.status==='open')||null;renderInfo();renderHistory();updateSaleStops();syncTripStops();return;
 }
 clearTimeout(realtimeRefreshTimer);
 realtimeRefreshTimer=setTimeout(async()=>{if(realtimeLoading)return;realtimeLoading=true;try{await loadData()}catch(e){console.error('Realtime refresh failed',e);setCloud('Ошибка синхронизации','error')}finally{realtimeLoading=false}},900);
}
function startRealtime(){
 if(realtimeChannel)return;
 realtimeChannel=client.channel('conductor-live-sync').on('postgres_changes',{event:'*',schema:'public'},payload=>{
  if(!String(payload.table||'').startsWith('conductor_'))return;
  handleRealtimePayload(payload);
 }).subscribe((status,error)=>{if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')console.error('Conductor Realtime:',status,error)});
}


let betaPaymentTicket=null;
function openBetaVoucherPayment(x){
 betaPaymentTicket=x;
 const panel=$('beta-payment');if(!panel)return;
 panel.innerHTML='<p class="eyebrow">НАЛИЧНЫЙ РАСЧЁТ · КАССОВЫЙ АППАРАТ</p><h3>'+esc(x.name)+'</h3><div class="beta-payment-total">'+money(x.total)+'</div><label class="field"><span>Получено наличными (BYN)</span><input id="betaCashReceived" type="text" inputmode="decimal" value="'+Number(x.total).toFixed(2).replace('.',',')+'"></label><div class="beta-payment-summary"><span>Сдача</span><b id="betaChangeValue">0,00 BYN</b></div><div class="beta-payment-actions"><button id="betaPayCash" class="primary-btn">ПРИНЯТЬ НАЛИЧНЫЕ</button></div><button id="betaPaymentCancel" class="beta-cancel" type="button">ОТМЕНА</button>';
 panel.hidden=false;window.__betaPaymentActive=true;
 const input=$('betaCashReceived'),cents=value=>Math.round(Number(String(value||'0').trim().replace(',','.'))*100),change=()=>{$('betaChangeValue').textContent=money(Math.max(0,cents(input.value)-Math.round(x.total*100))/100)};
 input.addEventListener('input',change);
 $('betaPayCash').onclick=()=>{const received=cents(input.value);if(received<Math.round(x.total*100)){toast('Недостаточно наличных','error');return}completeSale(x,'cash',received/100,null)};
 $('betaPaymentCancel').onclick=()=>{panel.hidden=true;panel.innerHTML='';window.__betaPaymentActive=false;betaPaymentTicket=null;toast('Оплата отменена','info')};
}

window.ConductorBeta = {
 getData(){return {routes:db.routes.filter(r=>!r.archived_at),cashShift:currentCashShift,cards:db.cards,currentShift,tickets:db.tickets};},
 toast,
 openReport(){if(currentCashShift){const rows=db.tickets.filter(t=>!t.archived_at&&t.cash_shift_id===currentCashShift.id);return cashShiftXReceipt(currentCashShift,rows)}const shift=db.cashShifts.filter(x=>x.status==='closed').sort((a,b)=>new Date(b.ended_at||b.started_at)-new Date(a.ended_at||a.started_at))[0];if(!shift)return ['КОНДУКТОР','КАССОВЫЙ ОТЧЁТ','НЕТ ЗАКРЫТЫХ КАССОВЫХ СМЕН'].join(String.fromCharCode(10));const rows=db.tickets.filter(t=>!t.archived_at&&t.cash_shift_id===shift.id);return cashShiftReceipt(shift,rows)},
 toggleCashShift(){if(currentCashShift)return closeCashShift();return openCashShift()},
 scanCatalogProduct(){return openCatalogScanner()},
 prepareSale(config){
  if(!currentCashShift){toast('Сначала открой кассовую смену в меню аппарата','error');return null}
  const qty=Math.max(1,Math.min(20,Math.floor(Number(config.qty)||1))),mult=Number(config.mult||1);
  let x;
  if(config.kind==='route'){
   const r=db.routes.find(z=>z.id===config.routeId&&!z.archived_at),a=Number(config.from),b=Number(config.to);
   if(!r||!Number.isInteger(a)||!Number.isInteger(b)||b<=a||b>=r.stops.length){toast('Проверь номера посадки и высадки','error');return null}
   const stops=b-a,segments=Array.isArray(r.segment_fares)?r.segment_fares:[],segmentTotal=segments.length>=b?segments.slice(a,b).reduce((sum,v)=>sum+Number(v||0),0):stops*Number(r.fare_per_stop||0),per=stops?segmentTotal/stops:0,total=Number((segmentTotal*mult*qty).toFixed(2));
   
   x={valid:true,r,a,b,stops,mult,per,qty,total,name:r.name,segmentTotal};
  }else{
   const price=Number(config.price||1.33),name=String(config.name||'Универсальный талон');
   if(!Number.isFinite(price)||price<=0){toast('Некорректная стоимость','error');return null}
   x={valid:true,universal:config.kind==='universal',custom:config.kind==='custom',product:config.kind==='product'?{name}:null,r:{id:null,name,stops:[name,name]},a:0,b:1,stops:1,mult:1,per:price,qty,total:Number((price*qty).toFixed(2)),name};
  }
  betaPaymentTicket=x;
  return {total:x.total,name:x.name,qty:x.qty};
 },
 async completeBetaSale(method,received,cardId){
  if(!betaPaymentTicket){toast('Нет подготовленного билета','error');return false}
  window.__betaPaymentActive=true;
  return await completeSale(betaPaymentTicket,method,received,cardId);
 },
 getTicketText(t){return latestTicketCopyText(t)}
};

function nav(tab){document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+tab))}
function init(){
 $('realClock').textContent=new Date().toLocaleTimeString('ru-RU');renderGameClock();setInterval(()=>{$('realClock').textContent=new Date().toLocaleTimeString('ru-RU');renderGameClock()},1000);
 document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>nav(b.dataset.tab)));
 document.querySelectorAll('[data-goto]').forEach(b=>b.addEventListener('click',()=>nav(b.dataset.goto)));
 document.querySelectorAll('.db-tab').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.db-tab').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.db-view').forEach(x=>x.classList.toggle('active',x.id==='db-'+b.dataset.dbtab));if(b.dataset.dbtab==='tickets')renderTickets()}));
 $('saleRoute').onchange=()=>{updateSaleStops();if(currentShift&&$('saleRoute').value&&currentShift.route_id!==$('saleRoute').value)assignShiftRoute($('saleRoute').value)};$('saleFrom').onchange=()=>{if(!currentShift)updateSaleStops();else updateFare()};$('saleTo').onchange=updateFare;$('saleFare').onchange=updateFare;$('saleQty').oninput=updateFare;
 $('qtyMinus').onclick=()=>{$('saleQty').value=Math.max(1,Number($('saleQty').value)-1);updateFare()};$('qtyPlus').onclick=()=>{$('saleQty').value=Math.min(20,Number($('saleQty').value)+1);updateFare()};
 $('copyLatestTicket').onclick=copyLatestTicket;$('openPayment').onclick=openPayment;$('openQrScannerTab').onclick=openCatalogScanner;$('openUniversalVoucher').addEventListener('click',()=>{try{openUniversalVoucher()}catch(e){console.error('Ошибка открытия универсального талона',e);toast('Не удалось открыть оплату: '+(e.message||'ошибка'),'error')}});$('printTicket').onclick=()=>ticketPrint(lastTickets.length?lastTickets:lastTicket);$('showPhoneQr').onclick=showPhoneQr;$('addScheduleFolder').onclick=()=>{const f=prompt('Название папки маршрута, например 102:');if(!f)return;activeScheduleFolder=f.trim();editSchedule(null)};$('scheduleFolders').onclick=e=>{const b=e.target.closest('[data-folder]');if(b){activeScheduleFolder=b.dataset.folder;renderSchedules()}};$('scheduleEntries').onclick=e=>{const add=e.target.closest('#addScheduleText'),edit=e.target.closest('[data-edit-schedule]'),dir=e.target.closest('[data-schedule-direction]');if(add)editSchedule(null);if(edit)editSchedule(db.schedules.find(s=>s.id===edit.dataset.editSchedule));if(dir){const x=db.schedules.find(s=>s.id===dir.dataset.scheduleDirection);if(x){const back=dir.dataset.direction==='back',pre=$('scheduleEntries').querySelector('[data-schedule-view="'+x.id+'"]');if(pre)pre.textContent=back?(x.return_body||reverseScheduleBody(x.body)):x.body;dir.parentElement.querySelectorAll('[data-schedule-direction]').forEach(b=>b.classList.toggle('active',b===dir))}}};$('tripScheduleFolder').onchange=renderTripScheduleOptions;
 $('tripCity').onchange=renderRouteSelects;$('liveRoute').onchange=()=>assignShiftRoute($('liveRoute').value);$('liveCurrentStop').onchange=()=>{if(currentShift){$('liveCurrentStop').value=String(currentShift.current_stop_index||0);toast('Используй кнопку «Следующая остановка»')}};$('liveEndStop').onchange=async()=>{if(!currentShift)return;const i=Number($('liveEndStop').value),current=Number(currentShift.current_stop_index||0);if(!Number.isInteger(i)||i<current){$('liveEndStop').value=String(currentShift.end_stop_index??current);toast('Конечная остановка не может быть раньше текущей','error');return}const route=activeTripRoute();if(!route||i>=route.stops.length){toast('Остановка не принадлежит действующему маршруту','error');syncTripStops();return}const q=await client.from('conductor_shifts').update({end_stop_index:i}).eq('id',currentShift.id).select().single();if(q.error){toast(q.error.message,'error');return}currentShift=q.data;db.shifts=db.shifts.map(s=>s.id===q.data.id?q.data:s);updateSaleStops();updateRouteSummary();toast('Конечная остановка рейса изменена','success')};$('gameClockPause').onclick=toggleGameClockPause;$('gameClockRate').onchange=()=>changeGameClockRate($('gameClockRate').value);$('gameClockBackHour').onclick=()=>jumpGameClock(-60);$('gameClockBack15').onclick=()=>jumpGameClock(-15);$('gameClockForward15').onclick=()=>jumpGameClock(15);$('gameClockForwardHour').onclick=()=>jumpGameClock(60);$('gameClockSet').onclick=setGameClockManually;$('gameClockManual').oninput=()=>{$('gameClockManual').dataset.touched='1'};$('startShift').onclick=startShift;$('endShift').onclick=endShift;$('tripNextStop').onclick=nextStop;$('cashNextStop').onclick=nextStop;$('openCashShift').onclick=openCashShift;$('closeCashShift').onclick=closeCashShift;
 $('dbCity').onchange=renderFleet;$('fleetSearch').oninput=renderFleet;$('routesCity').onchange=renderRoutes;
 $('addCard').onclick=()=>openCardEditor(null);$('cardsList').onclick=e=>{const edit=e.target.closest('[data-edit-card]'),top=e.target.closest('[data-card-topup]'),withdraw=e.target.closest('[data-card-withdraw]'),empty=e.target.closest('[data-card-empty]'),history=e.target.closest('[data-card-history]');if(edit)openCardEditor(db.cards.find(c=>c.id===edit.dataset.editCard));if(top)adjustVirtualCard(top.dataset.cardTopup,'top_up');if(withdraw)adjustVirtualCard(withdraw.dataset.cardWithdraw,'withdrawal');if(empty)adjustVirtualCard(empty.dataset.cardEmpty,'empty');if(history){const card=db.cards.find(c=>c.id===history.dataset.cardHistory);if(card)openCardHistory(card)}};$('addVehicle').onclick=()=>openVehicleEditor(null);$('addRoute').onclick=()=>openRouteEditor(null);$('tripAddRoute').onclick=()=>openRouteEditor(null);$('tripRoutesList').onclick=e=>{const ed=e.target.closest('[data-trip-edit-route]'),sel=e.target.closest('[data-trip-select-route]');if(ed)openRouteEditor(db.routes.find(r=>r.id===ed.dataset.tripEditRoute));if(sel)assignShiftRoute(sel.dataset.tripSelectRoute)};
 $('fleetList').onclick=e=>{const b=e.target.closest('[data-edit-vehicle]'),d=e.target.closest('[data-archive-vehicle]');if(b)openVehicleEditor(db.vehicles.find(v=>v.id===b.dataset.editVehicle));if(d)archiveRecord('conductor_vehicles',d.dataset.archiveVehicle)};
 $('routesList').onclick=e=>{const b=e.target.closest('[data-edit-route]'),d=e.target.closest('[data-archive-route]');if(b)openRouteEditor(db.routes.find(r=>r.id===b.dataset.editRoute));if(d)archiveRecord('conductor_routes',d.dataset.archiveRoute)};
 $('addNews').onclick=editNews;$('newsList').onclick=e=>{const d=e.target.closest('[data-archive-news]');if(d)archiveRecord('conductor_news',d.dataset.archiveNews)};$('archiveList').onclick=e=>{const b=e.target.closest('[data-restore-table]');if(b)restoreRecord(b.dataset.restoreTable,b.dataset.restoreId,b.dataset.restoreKey)};$('ticketsList').onclick=e=>{const b=e.target.closest('[data-archive-ticket]');if(b)archiveRecord('conductor_tickets',b.dataset.archiveTicket,'ticket_number')};
 $('modalClose').onclick=closeModal;$('modalLayer').onclick=e=>{if(e.target===$('modalLayer'))closeModal()};document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModal()});
}
document.addEventListener('DOMContentLoaded',async()=>{
 init();
 try{if(!window.supabase)throw new Error('Supabase SDK не загрузился');client=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{persistSession:false}});await loadData();startRealtime()}
 catch(e){console.error('Ошибка запуска Кондуктора',e);setCloud('Ошибка запуска','error');toast('Ошибка запуска: '+(e.message||String(e)),'error')}
});
})();