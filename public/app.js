const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const numberFmt = new Intl.NumberFormat('pt-BR');
const percentFmt = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
const chartColors = ['#2775d7','#20b9c8','#69b5ef','#425d89','#8ad6cf','#9aade1','#69a38e','#f0b45b','#aabbd0','#d48298'];
const charts = {};
let filters;
let schoolPage = 1;
let schoolSort = 'nome';
let schoolDirection = 'asc';
let schoolTimer;
let mapInstance;
let mapMarkers;
let toastTimer;

async function api(url) {
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.erro || 'Falha ao consultar os dados.');
  return data;
}
function enc(value) { return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[ch])); }
function pct(value) { return value == null || !Number.isFinite(Number(value)) ? '—' : percentFmt.format(Number(value)); }
function showToast(message) {
  const node = $('#toast'); node.textContent = message; node.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('show'), 3000);
}
function failure(error) { console.error(error); showToast(error.message || 'Ocorreu um erro ao carregar os dados.'); }
function setChart(id, canvas, config) {
  if (charts[id]) charts[id].destroy();
  const ctx = $(canvas);
  if (ctx && window.Chart) charts[id] = new Chart(ctx, config);
}
const axisFont = { family: 'DM Sans', size: 9 };

async function loadFilters() {
  filters = await api('/api/filters');
  const stateOptions = filters.estados.map(x => `<option value="${enc(x.sigla)}">${enc(x.sigla)}${x.regiao ? ` · ${enc(x.regiao)}` : ''}</option>`).join('');
  ['#stateFilter','#admState','#mapState'].forEach(selector => { $(selector).insertAdjacentHTML('beforeend', stateOptions); });
  const typeOptions = filters.tipos.map(type => `<option value="${enc(type)}">Tipo ${enc(type)}</option>`).join('');
  ['#typeFilter','#mapType'].forEach(selector => { $(selector).insertAdjacentHTML('beforeend', typeOptions); });
  const yearOptions = filters.anos.map(item => `<option value="${enc(item.ano)}">${enc(item.ano)}</option>`).join('');
  $('#yearFilter').insertAdjacentHTML('beforeend', yearOptions);
  const firstYear = Number(String(filters.avaliacoes.minimo).slice(0,4));
  const lastYear = Number(String(filters.avaliacoes.maximo).slice(0,4));
  const evaluationYears = Array.from({ length: Math.max(0,lastYear-firstYear+1) }, (_, i) => firstYear+i).reverse();
  const evaluationOptions = evaluationYears.map(year => `<option value="${year}">${year}</option>`).join('');
  ['#admFrom','#admTo'].forEach(selector => $(selector).insertAdjacentHTML('beforeend', evaluationOptions));
}

async function loadOverview() {
  const data = await api('/api/overview');
  const kpis = [
    ['Instituições',data.totais.instituicoes,'registros no Scorecard','▤','#2775d7','#eaf3ff'],
    ['Estados e regiões',data.totais.estados,'localidades cadastradas','⌖','#16a4aa','#e7f8f7'],
    ['Agências',data.totais.agencias,'acreditadoras registradas','✳','#775ad7','#f1edff'],
    ['Avaliações',data.totais.avaliacoes,'taxas de admissão registradas','↗','#df9b39','#fff6e7']
  ];
  $('#kpis').innerHTML = kpis.map(([label,value,note,icon,color,tint]) => `<article class="kpi" style="--accent:${color};--tint:${tint}"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon">${icon}</span></div><div class="kpi-value">${numberFmt.format(Number(value))}</div><div class="kpi-note">${note}</div></article>`).join('');
  setChart('year','#yearChart',{type:'line',data:{labels:data.porAno.map(x=>x.ano),datasets:[{data:data.porAno.map(x=>x.total),borderColor:'#2775d7',backgroundColor:'rgba(39,117,215,.10)',fill:true,tension:.34,pointRadius:2.5,pointHoverRadius:5,pointBackgroundColor:'#fff',pointBorderWidth:2,pointBorderColor:'#2775d7'}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{displayColors:false,callbacks:{label:c=>`${numberFmt.format(c.raw)} instituições`}}},scales:{x:{grid:{display:false},ticks:{font:axisFont,color:'#97a4b2',maxTicksLimit:9}},y:{beginAtZero:true,grid:{color:'#eef2f6'},border:{display:false},ticks:{font:axisFont,color:'#97a4b2',callback:v=>numberFmt.format(v)}}}}});
  const total = data.porTipo.reduce((sum,row)=>sum+Number(row.total),0); $('#typeTotal').textContent = numberFmt.format(total);
  setChart('type','#typeChart',{type:'doughnut',data:{labels:data.porTipo.map(x=>x.tipo==='Sem tipo'?x.tipo:`Tipo ${x.tipo}`),datasets:[{data:data.porTipo.map(x=>x.total),backgroundColor:chartColors,borderWidth:3,borderColor:'#fff',hoverOffset:5}]},options:{responsive:true,maintainAspectRatio:false,cutout:'76%',plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>`${c.label}: ${numberFmt.format(c.raw)}`}}}}});
  $('#typeLegend').innerHTML = data.porTipo.map((x,i)=>`<span class="legend-item"><i class="legend-dot" style="background:${chartColors[i%chartColors.length]}"></i>${x.tipo==='Sem tipo'?x.tipo:`Tipo ${enc(x.tipo)}`}</span>`).join('');
  setChart('states','#stateChart',{type:'bar',data:{labels:data.porEstado.map(x=>x.estado),datasets:[{data:data.porEstado.map(x=>x.total),backgroundColor:data.porEstado.map((_,i)=>i===0?'#2775d7':'#b7d3ef'),borderRadius:4,barThickness:10}]},options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{displayColors:false,callbacks:{label:c=>`${numberFmt.format(c.raw)} instituições`}}},scales:{x:{beginAtZero:true,grid:{color:'#eef2f6'},border:{display:false},ticks:{font:axisFont,color:'#97a4b2',callback:v=>numberFmt.format(v)}},y:{grid:{display:false},border:{display:false},ticks:{font:axisFont,color:'#728398'}}}}});
  $('#agencyPreview').innerHTML = data.agencias.slice(0,6).map((x,i)=>`<div class="rank-row"><span class="rank-number">${String(i+1).padStart(2,'0')}</span><span class="rank-name" title="${enc(x.nome)}">${enc(x.nome||'Agência sem nome')}</span><b class="rank-count">${numberFmt.format(x.instituicoes)}</b></div>`).join('');
}

async function loadSchools() {
  $('#schoolRows').innerHTML = '<tr><td colspan="6" class="empty">Carregando instituições…</td></tr>';
  const params = new URLSearchParams({page:schoolPage,limit:20,sort:schoolSort,direction:schoolDirection});
  const search = $('#schoolSearch').value.trim(), state = $('#stateFilter').value, type = $('#typeFilter').value, year = $('#yearFilter').value;
  if(search) params.set('search',search); if(state) params.set('state',state); if(type) params.set('type',type); if(year) params.set('year',year);
  const data = await api(`/api/institutions?${params}`);
  $('#schoolCount').textContent = `${numberFmt.format(data.total)} instituições encontradas`;
  if (!data.dados.length) $('#schoolRows').innerHTML = '<tr><td colspan="6" class="empty">Nenhuma instituição corresponde a esses filtros.</td></tr>';
  else $('#schoolRows').innerHTML = data.dados.map(row=>`<tr data-id="${row.id}"><td class="school-name" title="${enc(row.nome)}">${enc(row.nome)}</td><td><span class="state-pill">${enc(row.estado||'—')}</span></td><td><span class="type-pill">${row.tipo==null?'—':`Tipo ${enc(row.tipo)}`}</span></td><td>${enc(row.ano)}</td><td class="rate">${pct(row.taxa_admissao)}</td><td class="row-arrow">›</td></tr>`).join('');
  const totalPages = Math.max(data.paginas,1), start = Math.max(1,schoolPage-2), end = Math.min(totalPages,start+4);
  $('#pagination').innerHTML = `<span>Página ${data.pagina} de ${totalPages}</span><div class="page-controls"><button data-page-to="${Math.max(1,schoolPage-1)}" ${schoolPage<=1?'disabled':''}>←</button>${Array.from({length:Math.max(0,end-start+1)},(_,i)=>start+i).map(page=>`<button data-page-to="${page}" class="${page===schoolPage?'current':''}">${page}</button>`).join('')}<button data-page-to="${Math.min(totalPages,schoolPage+1)}" ${schoolPage>=totalPages?'disabled':''}>→</button></div>`;
}
async function showSchool(id) {
  $('#modalBody').innerHTML = '<div class="modal-loading">Carregando detalhes…</div>'; $('#modal').classList.add('open'); $('#modal').setAttribute('aria-hidden','false');
  try {
    const x = await api(`/api/institutions/${encodeURIComponent(id)}`);
    const address = [x.endereco,x.estado].filter(Boolean).join(' · ') || 'Não informado';
    const coords = x.latitude!=null&&x.longitude!=null?`${x.latitude}, ${x.longitude}`:'Não disponíveis';
    const agencies = Array.isArray(x.agencias)?x.agencias:[];
    $('#modalBody').innerHTML = `<div class="modal-kicker">INSTITUIÇÃO · ${enc(x.estado||'SEM ESTADO')}</div><h2 id="modalTitle">${enc(x.nome)}</h2><p class="modal-subtitle">Registro #${enc(x.id)} · Ano de referência ${enc(x.ano)}</p><div class="detail-grid"><div class="detail"><label>Endereço</label><b>${enc(address)}</b></div><div class="detail"><label>Coordenadas</label><b>${enc(coords)}</b></div><div class="detail"><label>Tipo registrado</label><b>${x.tipo==null?'Não informado':`Tipo ${enc(x.tipo)}`}</b></div><div class="detail"><label>Taxa de admissão</label><b>${pct(x.taxa_admissao)}</b></div><div class="detail"><label>Classificação Carnegie</label><b>${x.classificacao_basica==null?'Não informada':`${enc(x.classificacao_basica)}${x.carnegie?` · ${enc(x.carnegie)}`:''}`}</b></div><div class="detail"><label>Data da avaliação</label><b>${x.data_avaliacao?new Date(`${x.data_avaliacao}T12:00:00`).toLocaleDateString('pt-BR'):'Não disponível'}</b></div></div><div class="modal-section">Agências acreditadoras</div><div class="agency-chips">${agencies.length?agencies.map(a=>`<span class="agency-chip">${enc(a.nome)}</span>`).join(''):'<span class="modal-subtitle">Nenhuma agência vinculada.</span>'}</div>`;
  } catch(error) { $('#modalBody').innerHTML=`<p class="empty">${enc(error.message)}</p>`; }
}

function wrapCarnegieLabel(value, maxLength = 24) {
  const words = String(value || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && candidate.length > maxLength) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function loadAdmissions() {
  const params = new URLSearchParams(); if($('#admState').value)params.set('state',$('#admState').value);if($('#admFrom').value)params.set('de',$('#admFrom').value);if($('#admTo').value)params.set('ate',$('#admTo').value);
  const data = await api(`/api/admissions?${params}`);
  $('#admissionMean').textContent = pct(data.resumo.media); $('#admissionTotal').textContent = `${numberFmt.format(data.resumo.total)} avaliações`;
  setChart('admissionStates','#admissionStateChart',{type:'bar',data:{labels:data.porEstado.map(x=>x.estado),datasets:[{data:data.porEstado.map(x=>x.media*100),backgroundColor:'#76b8d7',borderRadius:4,barThickness:9}]},options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>`${c.raw.toLocaleString('pt-BR',{maximumFractionDigits:1})}% · média do estado`}}},scales:{x:{min:0,max:100,grid:{color:'#eef2f6'},border:{display:false},ticks:{font:axisFont,color:'#97a4b2',callback:v=>`${v}%`}},y:{grid:{display:false},border:{display:false},ticks:{font:axisFont,color:'#728398'}}}}});
  const carnegie = data.porCarnegie;
  $('.carnegie-chart-inner').style.height = `${Math.max(390, carnegie.length * 40)}px`;
  setChart('carnegie','#carnegieChart',{type:'bar',data:{labels:carnegie.map(x=>x.descricao),datasets:[{data:carnegie.map(x=>x.media*100),backgroundColor:chartColors[1],borderRadius:4,barThickness:16}]},options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>`Média da nota (escala 0–100): ${c.raw.toLocaleString('pt-BR',{maximumFractionDigits:1})}`}}},scales:{x:{position:'top',min:0,max:100,grid:{color:'#eef2f6'},border:{display:false},title:{display:true,text:'Média da nota (escala 0–100)',color:'#728398',font:axisFont},ticks:{font:axisFont,color:'#97a4b2',callback:v=>numberFmt.format(Number(v))}},y:{grid:{display:false},border:{display:false},ticks:{autoSkip:false,padding:6,font:axisFont,color:'#728398',callback:(value,index)=>wrapCarnegieLabel(carnegie[index]?.descricao)}}}}});
}

let accreditationData = [];
async function loadAccreditation() {
  accreditationData = await api('/api/accreditation');
  $('#agencyCount').textContent = `${numberFmt.format(accreditationData.length)} agências cadastradas`;
  renderAgencies();
  const top = accreditationData.slice(0,12);
  setChart('agencies','#agencyChart',{type:'bar',data:{labels:top.map(x=>x.nome),datasets:[{data:top.map(x=>x.instituicoes),backgroundColor:top.map((_,i)=>i===0?'#2775d7':'#91bce8'),borderRadius:4,barThickness:12}]},options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>`${numberFmt.format(c.raw)} instituições`}}},scales:{x:{beginAtZero:true,grid:{color:'#eef2f6'},border:{display:false},ticks:{font:axisFont,color:'#97a4b2'}},y:{grid:{display:false},border:{display:false},ticks:{font:axisFont,color:'#728398'}}}}});
}
function renderAgencies() {
  const query=$('#agencySearch').value.trim().toLocaleLowerCase('pt-BR');
  const rows=accreditationData.filter(x=>`${x.nome} ${x.codigo}`.toLocaleLowerCase('pt-BR').includes(query));
  $('#agencyRows').innerHTML=rows.length?rows.map(x=>`<tr data-agency="${enc(x.codigo)}"><td class="school-name">${enc(x.nome)}</td><td>${enc(x.codigo)}</td><td>${numberFmt.format(x.instituicoes)}</td><td class="row-arrow">›</td></tr>`).join(''):'<tr><td colspan="4" class="empty">Nenhuma agência encontrada.</td></tr>';
}
async function showAgency(code) {
  const agency=accreditationData.find(x=>x.codigo===code); if(!agency)return;
  $('#modal').classList.add('open');$('#modal').setAttribute('aria-hidden','false');$('#modalBody').innerHTML='<div class="modal-loading">Carregando instituições vinculadas…</div>';
  try {
    const data=await api(`/api/accreditation/${encodeURIComponent(code)}/institutions?limit=100`);
    const items=data.instituicoes.map(x=>`<div class="rank-row"><span class="rank-number">${enc(x.estado||'—')}</span><span class="rank-name" title="${enc(x.nome)}">${enc(x.nome)}</span><span class="rank-count">${enc(x.ano)}</span></div>`).join('');
    $('#modalBody').innerHTML=`<div class="modal-kicker">AGÊNCIA ACREDITADORA</div><h2 id="modalTitle">${enc(data.agencia.nome)}</h2><p class="modal-subtitle">Código ${enc(data.agencia.codigo)} · ${numberFmt.format(agency.instituicoes)} instituições vinculadas</p><div class="modal-section">Instituições relacionadas · até 100 registros</div><div class="mini-ranking">${items||'<p class="modal-subtitle">Nenhuma instituição vinculada.</p>'}</div>`;
  } catch(error){$('#modalBody').innerHTML=`<p class="empty">${enc(error.message)}</p>`;}
}

async function loadMap() {
  const params=new URLSearchParams({limit:1500});if($('#mapState').value)params.set('state',$('#mapState').value);if($('#mapType').value)params.set('type',$('#mapType').value);
  const result=await api(`/api/map?${params}`);$('#mapCount').textContent=numberFmt.format(result.total);
  if(!mapInstance){mapInstance=L.map('mapCanvas',{scrollWheelZoom:false}).setView([39.5,-98.35],4);L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'&copy; OpenStreetMap contributors'}).addTo(mapInstance);mapMarkers=L.markerClusterGroup({showCoverageOnHover:false,maxClusterRadius:45});mapInstance.addLayer(mapMarkers);}
  mapMarkers.clearLayers();
  result.dados.forEach(x=>{const marker=L.marker([x.latitude,x.longitude]);marker.bindPopup(`<div class="map-popup"><b>${enc(x.nome)}</b><span>${enc(x.estado||'Estado não informado')} · tipo ${enc(x.tipo??'—')} · ${enc(x.ano)}</span><span>Taxa de admissão: ${pct(x.taxa_admissao)}</span></div>`);marker.on('click',()=>{});mapMarkers.addLayer(marker);});
  requestAnimationFrame(()=>mapInstance.invalidateSize());
}

const pageNames={overview:'Visão geral',institutions:'Instituições',admissions:'Taxa de admissão',accreditation:'Acreditação',map:'Mapa'};
const loadedPages=new Set();
async function navigate() {
  const page=location.hash.slice(1)||'overview';const current=pageNames[page]?page:'overview';
  $$('.page').forEach(section=>section.classList.toggle('active',section.id===`page-${current}`));
  $$('.nav-item').forEach(link=>link.classList.toggle('active',link.dataset.page===current));$('#crumb').textContent=pageNames[current];$('#sidebar').classList.remove('open');
  const loaders={overview:loadOverview,institutions:loadSchools,admissions:loadAdmissions,accreditation:loadAccreditation,map:loadMap};
  try { if(current==='overview'||!loadedPages.has(current)){await loaders[current]();loadedPages.add(current);}else if(current==='institutions')await loadSchools(); }
  catch(error){failure(error);}
  if(current==='map'&&mapInstance)requestAnimationFrame(()=>mapInstance.invalidateSize());
}

$('#menuToggle').addEventListener('click',()=>$('#sidebar').classList.toggle('open'));
$('#schoolSearch').addEventListener('input',()=>{clearTimeout(schoolTimer);schoolTimer=setTimeout(()=>{schoolPage=1;loadSchools().catch(failure);},280);});
['#stateFilter','#typeFilter','#yearFilter'].forEach(s=>$(s).addEventListener('change',()=>{schoolPage=1;loadSchools().catch(failure);}));
$$('th button[data-sort]').forEach(button=>button.addEventListener('click',()=>{schoolSort=button.dataset.sort;schoolDirection=schoolDirection==='asc'?'desc':'asc';loadSchools().catch(failure);}));
$('#schoolRows').addEventListener('click',event=>{const row=event.target.closest('tr[data-id]');if(row)showSchool(row.dataset.id);});
$('#pagination').addEventListener('click',event=>{const button=event.target.closest('[data-page-to]');if(button&&!button.disabled){schoolPage=Number(button.dataset.pageTo);loadSchools().catch(failure);}});
['#admState','#admFrom','#admTo'].forEach(s=>$(s).addEventListener('change',()=>loadAdmissions().catch(failure)));
$('#agencySearch').addEventListener('input',renderAgencies);
$('#agencyRows').addEventListener('click',event=>{const row=event.target.closest('tr[data-agency]');if(row)showAgency(row.dataset.agency);});
['#mapState','#mapType'].forEach(s=>$(s).addEventListener('change',()=>loadMap().catch(failure)));
function closeModal(){ $('#modal').classList.remove('open');$('#modal').setAttribute('aria-hidden','true'); }
$('#modalClose').addEventListener('click',closeModal);$('#modal').addEventListener('click',event=>{if(event.target.id==='modal')closeModal();});document.addEventListener('keydown',event=>{if(event.key==='Escape')closeModal();});
window.addEventListener('hashchange',navigate);
(async()=>{try{await api('/api/health');await loadFilters();await navigate();}catch(error){failure(error);$('#kpis').innerHTML='<div class="empty">Não foi possível conectar ao banco. Confira o arquivo .env e reinicie o servidor.</div>';}})();
