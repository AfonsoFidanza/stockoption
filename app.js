/* StockOption — app.js (script clássico, carregado no fim do <body>) */
/* ================= utilidades ================= */
const $=s=>document.querySelector(s);
const LS={get:(k,d)=>{try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}},set:(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};
function normDB(r){r=r||{};return{wl:[],pf:[],key:'',hist:{},alerts:[],sum:{},updated:0,...r,cfg:{notify:false,...(r.cfg||{})}}}
let DB=normDB(LS.get('so_db',null)||{wl:LS.get('wl',[]),pf:LS.get('pf',[]),key:LS.get('fh_key','')});
let KEY=DB.key, CUR=null, SUB='resumo', EDIT=null, VIEW='painel';
const CACHE={}, QUOTES={};
const lin=(v,bad,good)=>{if(v==null||isNaN(v))return null;const t=(v-bad)/(good-bad);return Math.round(Math.max(0,Math.min(1,t))*100)};
const avg=a=>{a=a.filter(x=>x!=null&&!isNaN(x));return a.length?Math.round(a.reduce((s,x)=>s+x,0)/a.length):null};
const pick=(m,ks)=>{for(const k of ks){const v=m?.[k];if(v!=null&&v!==''&&!isNaN(v))return +v}return null};
const f=(v,t)=>v==null||isNaN(v)?'—':t==='%'?v.toFixed(1).replace('.',',')+'%':t==='x'?v.toFixed(1).replace('.',',')+'x':t==='$'?v.toLocaleString('pt-PT',{minimumFractionDigits:2,maximumFractionDigits:2}):(+v).toFixed(2).replace('.',',');
const fe=v=>v==null||isNaN(v)?'—':v.toLocaleString('pt-PT',{style:'currency',currency:'EUR'});
const sg=v=>v==null||isNaN(v)?'':v>=0?'+':'';
const day=d=>new Date(Date.now()-d*864e5).toISOString().slice(0,10);
const today=()=>new Date().toISOString().slice(0,10);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function verdict(s){if(s==null)return{t:'Sem dados',c:'so-n'};if(s>=65)return{t:'Investir',c:'so-g'};if(s>=45)return{t:'Aguardar',c:'so-a'};return{t:'Não investir',c:'so-r'}}
function hzv(s){if(s==null)return{t:'Sem dados',c:'so-n'};if(s>=65)return{t:'Favorável',c:'so-g'};if(s>=45)return{t:'Neutro',c:'so-a'};return{t:'Desfavorável',c:'so-r'}}
const badge=s=>{const v=verdict(s);return `<span class="so-badge ${v.c}">${v.t}${s!=null?' · '+s:''}</span>`};
const hzb=(l,s)=>{const v=hzv(s);return `<span class="so-badge ${v.c}">${l}: ${v.t}</span>`};
const col=s=>s==null?'#8C94A0':s>=65?'var(--income)':s>=45?'var(--warn)':'var(--expense)';
const barH=s=>`<div class="gauge-track" style="height:8px;margin:6px 0 0;"><div class="gauge-fill" style="width:${s??0}%;background:${col(s)}"></div></div>`;
const ref=r=>r.doi?`${esc(r.t)} <a href="https://doi.org/${r.doi}" target="_blank">doi:${r.doi}</a>`:esc(r.t);
function status(t){const el=$('#upd');if(el)el.textContent=t}
let tT;function toast(t){const el=$('#toast');el.textContent=t;el.classList.add('show');clearTimeout(tT);tT=setTimeout(()=>el.classList.remove('show'),3000)}
const tick=s=>`'${esc(s).replace(/\\/g,'')}'`;

/* ================= API Finnhub com limite (60/min no plano grátis) ================= */
const stamps=[];let chain=Promise.resolve();
function api(path,params={}){
 const p=chain.then(async()=>{
  while(true){const now=Date.now();while(stamps.length&&now-stamps[0]>60000)stamps.shift();if(stamps.length<55)break;await new Promise(r=>setTimeout(r,1000))}
  stamps.push(Date.now());await new Promise(r=>setTimeout(r,120));
 });
 chain=p.catch(()=>{});
 return p.then(async()=>{
  const qs=new URLSearchParams({...params,token:KEY});
  const r=await fetch(`https://finnhub.io/api/v1/${path}?${qs}`);
  if(r.status===401||r.status===403)throw new Error('Chave inválida ou dados não incluídos no plano grátis');
  if(r.status===429)throw new Error('Limite de pedidos atingido, tenta daqui a 1 minuto');
  if(!r.ok)throw new Error('Erro '+r.status);
  return r.json();
 });
}
const safe=p=>p.catch(e=>{console.warn(e);return null});

/* ================= recolha de dados ================= */
async function loadAll(s){
 status('A carregar '+s+'…');
 const [p,q,m,rec,earn,peers]=await Promise.all([
  safe(api('stock/profile2',{symbol:s})),safe(api('quote',{symbol:s})),safe(api('stock/metric',{symbol:s,metric:'all'})),
  safe(api('stock/recommendation',{symbol:s})),safe(api('stock/earnings',{symbol:s})),safe(api('stock/peers',{symbol:s}))]);
 const d={s,p:p||{},q:q||{},raw:m||{},rec:rec||[],earn:earn||[],peers:(peers||[]).filter(x=>x!==s).slice(0,4),ts:Date.now()};
 if(q?.c)QUOTES[s]=q;
 d.m=extract(d.raw.metric||{});
 CACHE[s]=d;await loadNews(s,true);
 analyse(d);DB.sum[s]={score:d.global,name:d.p.name||s,cur:d.p.currency||'',ind:d.p.finnhubIndustry||''};
 status('Análise de '+s+' atualizada às '+new Date().toLocaleTimeString('pt-PT'));
 return d;
}
async function loadNews(s,quiet){
 const d=CACHE[s];if(!d)return;
 const cn=await safe(api('company-news',{symbol:s,from:day(14),to:day(0)}))||[];
 let sec=[];for(const pr of d.peers){const n=await safe(api('company-news',{symbol:pr,from:day(7),to:day(0)}))||[];sec=sec.concat(n.slice(0,10).map(x=>({...x,peer:pr})))}
 const ded=a=>{const seen=new Set();return a.filter(x=>{const k=(x.headline||'').toLowerCase();if(!k||seen.has(k))return false;seen.add(k);return true}).sort((a,b)=>b.datetime-a.datetime)};
 d.newsC=ded(cn).slice(0,40).map(scoreNews);d.newsS=ded(sec).slice(0,40).map(scoreNews);d.newsTs=Date.now();
 if(!quiet){analyse(d);postAnalyse(s);if(CUR===s&&VIEW==='empresa')renderEmpresa();renderCarteira()}
}

/* ================= métricas ================= */
function extract(m){const x={
 pe:pick(m,['peTTM','peBasicExclExtraTTM','peExclExtraTTM','peNormalizedAnnual']),
 pb:pick(m,['pbQuarterly','pbAnnual']),ps:pick(m,['psTTM','psAnnual']),
 roe:pick(m,['roeTTM','roeRfy','roe5Y']),roa:pick(m,['roaTTM','roaRfy','roa5Y']),roi:pick(m,['roiTTM','roiAnnual','roi5Y']),
 netM:pick(m,['netProfitMarginTTM','netProfitMarginAnnual']),opM:pick(m,['operatingMarginTTM','operatingMarginAnnual']),grossM:pick(m,['grossMarginTTM','grossMarginAnnual']),
 revG5:pick(m,['revenueGrowth5Y']),revG:pick(m,['revenueGrowthTTMYoy','revenueGrowthQuarterlyYoy']),
 epsG5:pick(m,['epsGrowth5Y']),epsG:pick(m,['epsGrowthTTMYoy','epsGrowthQuarterlyYoy']),
 de:pick(m,['totalDebt/totalEquityQuarterly','totalDebt/totalEquityAnnual','longTermDebt/equityQuarterly']),
 cr:pick(m,['currentRatioQuarterly','currentRatioAnnual']),
 r52:pick(m,['52WeekPriceReturnDaily']),r26:pick(m,['26WeekPriceReturnDaily']),hi52:pick(m,['52WeekHigh']),lo52:pick(m,['52WeekLow']),
 beta:pick(m,['beta']),dy:pick(m,['currentDividendYieldTTM','dividendYieldIndicatedAnnual']),payout:pick(m,['payoutRatioTTM','payoutRatioAnnual']),divG5:pick(m,['dividendGrowthRate5Y']),
 mcap:pick(m,['marketCapitalization'])};
 x.peg=x.pe>0&&x.epsG5>0?x.pe/x.epsG5:null;x.ey=x.pe>0?100/x.pe:null;return x}
const peS=pe=>pe==null?null:pe<=0?0:lin(pe,40,12);

/* ================= notícias: sentimento (léxico financeiro inspirado em Loughran & McDonald, 2011) ================= */
const POS='beat beats beating surge surged soar soared record growth gain gains strong stronger profit profitable upgrade upgraded outperform exceed exceeded exceeds raise raised raises boost boosted expand expansion improve improved improvement rally rallies win wins won approval approved breakthrough partnership buyback bullish optimistic success successful robust rebound tops jump jumps jumped accelerate accelerating innovative milestone momentum upside higher'.split(' ');
const NEG='miss misses missed plunge plunged plunges fall falls fell drop drops dropped decline declines declined loss losses weak weaker downgrade downgraded underperform lawsuit sue sued probe investigation fraud recall layoff layoffs cut cuts warning warns warned bankruptcy default fine fined penalty slump tumble tumbles tumbled bearish concern concerns risk risks delay delayed halt strike scandal antitrust slowdown crash selloff sell-off volatile uncertainty tariff tariffs lower downside shortfall investigate'.split(' ');
const PR=new RegExp('\\b('+POS.join('|')+')\\b','gi'),NR=new RegExp('\\b('+NEG.join('|')+')\\b','gi');
function senti(t){t=t||'';const p=(t.match(PR)||[]).length,n=(t.match(NR)||[]).length;return{p,n}}
function scoreNews(x){const h=senti(x.headline),s=senti(x.summary);const p=2*h.p+s.p,n=2*h.n+s.n;return{...x,sent:p+n?Math.round((p-n)/(p+n)*100):0}}
const THEMES=[
 {k:'Resultados e previsões',re:/earnings|quarter|revenue|guidance|\beps\b|results|forecast|outlook/i,txt:'Os preços tendem a reagir nos dias da apresentação de resultados, e quando os resultados surpreendem, o preço costuma continuar a mover-se no mesmo sentido durante semanas (chamado "deriva pós-resultados").',r:{t:'Bernard & Thomas (1989), Journal of Accounting Research.',doi:'10.2307/2491062'}},
 {k:'Opinião de analistas',re:/upgrade|downgrade|price target|rating|analyst/i,txt:'Subidas e descidas de recomendação dos analistas têm efeito no preço durante algumas semanas; as descidas costumam ter impacto mais forte e duradouro do que as subidas.',r:{t:'Womack (1996), Journal of Finance.',doi:'10.1111/j.1540-6261.1996.tb05205.x'}},
 {k:'Aquisições e fusões',re:/acqui|merger|takeover|\bdeal\b|buyout/i,txt:'Em média, quando uma empresa compra outra, as ações da compradora ficam estáveis ou descem ligeiramente no anúncio, e as da empresa comprada sobem.',r:{t:'Andrade, Mitchell & Stafford (2001), Journal of Economic Perspectives.',doi:'10.1257/jep.15.2.103'}},
 {k:'Justiça e regulação',re:/lawsuit|court|regulat|antitrust|probe|investigat|\bsec\b|\bfine|ftc|doj|commission/i,txt:'Processos e investigações criam incerteza e custos potenciais; costumam pressionar o preço até haver uma decisão clara.',r:{t:'Tetlock, Saar-Tsechansky & Macskassy (2008), Journal of Finance (notícias negativas antecipam resultados piores).',doi:'10.1111/j.1540-6261.2008.01362.x'}},
 {k:'Produtos e inovação',re:/launch|unveil|new product|\bai\b|chip|fda|patent|approval/i,txt:'Lançamentos e aprovações (ex: FDA) podem abrir novas fontes de receita; o efeito depende de o mercado já os esperar ou não.',r:{t:'Tetlock et al. (2008), Journal of Finance.',doi:'10.1111/j.1540-6261.2008.01362.x'}},
 {k:'Gestão e reestruturação',re:/layoff|job cuts|restructur|\bceo\b|resign|appoint|steps down/i,txt:'Mudanças de gestão e reestruturações trazem incerteza a curto prazo; o mercado avalia se melhoram a rentabilidade futura.',r:{t:'Tetlock (2007), Journal of Finance.',doi:'10.1111/j.1540-6261.2007.01232.x'}},
 {k:'Dividendos e recompras',re:/dividend|buyback|repurchase|split/i,txt:'Anúncios de recompra de ações foram seguidos, em média, de retornos acima do mercado nos anos seguintes; aumentos de dividendo são um sinal positivo de confiança da gestão.',r:{t:'Ikenberry, Lakonishok & Vermaelen (1995), Journal of Financial Economics; Michaely, Thaler & Womack (1995), Journal of Finance.',doi:'10.1016/0304-405X(95)00826-Z'}},
 {k:'Economia e macro',re:/tariff|inflation|interest rate|\bfed\b|recession|china|economy/i,txt:'Temas macroeconómicos (juros, tarifas, recessão) afetam todo o setor ao mesmo tempo, não só esta empresa.',r:{t:'Tetlock (2007), Journal of Finance.',doi:'10.1111/j.1540-6261.2007.01232.x'}}];
function newsAgg(arr){if(!arr||!arr.length)return{score:null,n:0,themes:[]};
 const w=arr.map(x=>Math.exp(-(Date.now()/1000-x.datetime)/(5*86400)));const sw=w.reduce((a,b)=>a+b,0)||1;
 const score=Math.round(arr.reduce((s,x,i)=>s+x.sent*w[i],0)/sw);
 const themes=THEMES.map(t=>{const it=arr.filter(x=>t.re.test((x.headline||'')+' '+(x.summary||'')));return{...t,n:it.length,s:it.length?Math.round(it.reduce((a,x)=>a+x.sent,0)/it.length):0}}).filter(t=>t.n).sort((a,b)=>b.n-a.n);
 return{score,n:arr.length,themes}}

/* ================= análise: fatores ================= */
function analyse(d){
 const m=d.m,q=d.q||{};
 const pHigh=q.c&&m.hi52?q.c/m.hi52*100:null;
 const r0=d.rec[0],r3=d.rec[3];
 const recR=r=>{if(!r)return null;const t=r.strongBuy+r.buy+r.hold+r.sell+r.strongSell;return t?(2*r.strongBuy+r.buy-r.sell-2*r.strongSell)/(2*t):null};
 const rr=recR(r0),rr3=recR(r3);
 const e4=(d.earn||[]).slice(0,4).filter(e=>e.actual!=null&&e.estimate!=null);
 const surp=e4.length?e4.reduce((a,e)=>a+(e.surprisePercent??0),0)/e4.length:null,beats=e4.filter(e=>e.actual>=e.estimate).length;
 d.nc=newsAgg(d.newsC);d.ns=newsAgg(d.newsS);
 const F=[
 {id:'val',tipo:'Principal',nome:'Valorização (está cara ou barata?)',desc:'Compara o preço da ação com o que a empresa ganha, vale e vende. Quanto mais baixo, mais "barata".',ref:{t:'Fama & French (1992), Journal of Finance: ações "baratas" (valor) tiveram retornos médios superiores.',doi:'10.1111/j.1540-6261.1992.tb04398.x'},
  it:[['P/E (preço/lucro)',m.pe,'x',peS(m.pe),'Quantos anos de lucro atual pagas pela ação. Abaixo de 15 é barato; acima de 30 é caro.'],
      ['P/B (preço/valor contabilístico)',m.pb,'x',lin(m.pb,8,1.5),'Preço face ao património da empresa. Abaixo de 1,5 é barato.'],
      ['P/S (preço/vendas)',m.ps,'x',lin(m.ps,10,1.5),'Preço face às vendas anuais. Abaixo de 2 é barato.'],
      ['PEG (P/E ÷ crescimento)',m.peg,'n',lin(m.peg,3,1),'P/E ajustado ao crescimento. Abaixo de 1 = barato para o que cresce.']]},
 {id:'rent',tipo:'Principal',nome:'Rentabilidade (ganha bem dinheiro?)',desc:'Mostra quanto lucro a empresa tira das vendas e do dinheiro investido.',ref:{t:'Novy-Marx (2013), Journal of Financial Economics: empresas mais rentáveis tiveram retornos superiores.',doi:'10.1016/j.jfineco.2013.01.003'},
  it:[['ROE (retorno sobre capital próprio)',m.roe,'%',lin(m.roe,0,20),'Lucro por cada 100€ dos acionistas. Acima de 15% é muito bom.'],
      ['ROA (retorno sobre ativos)',m.roa,'%',lin(m.roa,0,10),'Lucro por cada 100€ de ativos. Acima de 8% é bom.'],
      ['Margem líquida',m.netM,'%',lin(m.netM,0,20),'De cada 100€ vendidos, quanto fica de lucro final.'],
      ['Margem operacional',m.opM,'%',lin(m.opM,0,25),'Lucro do negócio principal antes de juros e impostos.']]},
 {id:'cresc',tipo:'Principal',nome:'Crescimento (está a crescer?)',desc:'Ritmo a que as vendas e os lucros por ação aumentam.',ref:{t:'Lynch (1989), "One Up on Wall Street": preferir empresas com crescimento sólido de lucros.'},
  it:[['Crescimento vendas (5 anos/ano)',m.revG5,'%',lin(m.revG5,-5,15),'Média anual dos últimos 5 anos. Acima de 10% é forte.'],
      ['Crescimento vendas (último ano)',m.revG,'%',lin(m.revG,-5,15),'Variação face ao ano anterior.'],
      ['Crescimento lucro/ação (5 anos/ano)',m.epsG5,'%',lin(m.epsG5,-5,20),'Média anual do lucro por ação.'],
      ['Crescimento lucro/ação (último ano)',m.epsG,'%',lin(m.epsG,-10,25),'Variação face ao ano anterior.']]},
 {id:'saude',tipo:'Principal',nome:'Saúde financeira (aguenta tempos difíceis?)',desc:'Nível de dívida e capacidade de pagar as contas de curto prazo.',ref:{t:'Graham (1949), "The Intelligent Investor": preferir empresas com pouca dívida e boa liquidez.'},
  it:[['Dívida / capital próprio',m.de,'x',lin(m.de,2.5,0.3),'Quanto deve face ao que é dos acionistas. Abaixo de 1 é confortável.'],
      ['Liquidez corrente',m.cr,'x',lin(m.cr,0.8,2),'Ativos de curto prazo ÷ dívidas de curto prazo. Acima de 1,5 é seguro.']]},
 {id:'mom',tipo:'Secundário',nome:'Tendência do preço (momentum)',desc:'Ações que subiram nos últimos meses tenderam a continuar a subir no curto prazo.',ref:{t:'Jegadeesh & Titman (1993), Journal of Finance.',doi:'10.1111/j.1540-6261.1993.tb04702.x'},
  it:[['Variação 12 meses',m.r52,'%',lin(m.r52,-20,30),'Quanto o preço mudou num ano.'],
      ['Variação 6 meses',m.r26,'%',lin(m.r26,-10,20),'Quanto o preço mudou em 6 meses.'],
      ['Preço vs máximo de 52 semanas',pHigh,'%',lin(pHigh,70,98),'Perto de 100% = está perto do máximo do ano (sinal de força).']]},
 {id:'risco',tipo:'Secundário',nome:'Risco (oscila muito?)',desc:'Beta mede quanto a ação oscila face ao mercado. 1 = igual ao mercado.',ref:{t:'Baker, Bradley & Wurgler (2011), Financial Analysts Journal.',doi:'10.2469/faj.v67.n1.4'},
  it:[['Beta',m.beta,'n',lin(m.beta,2,0.7),'Abaixo de 1 = mais estável que o mercado; acima de 1,5 = muito volátil.']]},
 {id:'anal',tipo:'Secundário',nome:'Opinião dos analistas',desc:'Consenso dos analistas profissionais que acompanham a empresa.',ref:{t:'Womack (1996), Journal of Finance.',doi:'10.1111/j.1540-6261.1996.tb05205.x'},
  it:[['Consenso atual',rr==null?null:rr*100,'n',lin(rr,-0.2,0.7),r0?`Compra forte ${r0.strongBuy} · Compra ${r0.buy} · Manter ${r0.hold} · Vender ${r0.sell} · Venda forte ${r0.strongSell}`:'Sem dados'],
      ['Evolução em 3 meses',rr!=null&&rr3!=null?(rr-rr3)*100:null,'n',rr!=null&&rr3!=null?lin(rr-rr3,-0.15,0.15):null,'Positivo = analistas mais otimistas do que há 3 meses.']]},
 {id:'surp',tipo:'Secundário',nome:'Surpresas nos resultados',desc:'Se a empresa tem batido as previsões de lucro dos analistas.',ref:{t:'Bernard & Thomas (1989), Journal of Accounting Research.',doi:'10.2307/2491062'},
  it:[['Surpresa média (4 trimestres)',surp,'%',lin(surp,-5,8),'Quanto o lucro real ficou acima (+) ou abaixo (−) do previsto.'],
      ['Trimestres acima do previsto',e4.length?beats:null,'n',e4.length?Math.round(beats/e4.length*100):null,`${beats} de ${e4.length}`]]},
 {id:'news',tipo:'Secundário',nome:'Tom das notícias',desc:'Se as notícias recentes da empresa e do setor são positivas ou negativas (análise automática de palavras).',ref:{t:'Loughran & McDonald (2011), Journal of Finance; Tetlock (2007), Journal of Finance.',doi:'10.1111/j.1540-6261.2010.01625.x'},
  it:[['Notícias da empresa (14 dias)',d.nc.score,'n',d.nc.score==null?null:lin(d.nc.score,-40,40),`${d.nc.n} notícias analisadas (−100 a +100)`],
      ['Notícias do setor (7 dias)',d.ns.score,'n',d.ns.score==null?null:lin(d.ns.score,-40,40),`${d.ns.n} notícias de concorrentes: ${d.peers.join(', ')||'—'}`]]}];
 F.forEach(x=>x.score=avg(x.it.map(i=>i[3])));
 d.F=F;
 const P=avg(F.filter(x=>x.tipo==='Principal').map(x=>x.score)),S=avg(F.filter(x=>x.tipo==='Secundário').map(x=>x.score));
 d.P=P;d.S=S;d.global=P==null?S:S==null?P:Math.round(0.7*P+0.3*S);
 d.ST=strategies(d,pHigh);
 d.out=outlook(d);
}

/* ================= estratégias ================= */
function series(d,keys){const a=d.raw?.series?.annual||{};for(const k of keys)if(Array.isArray(a[k])&&a[k].length)return a[k].slice().sort((x,y)=>y.period.localeCompare(x.period)).map(x=>x.v);return null}
function strategies(d,pHigh){const m=d.m;const L=[];
 const chk=(t,ok,v)=>({t,ok:ok==null?null:!!ok,v});
 const pct=c=>{const a=c.filter(x=>x.ok!=null);return a.length?Math.round(a.filter(x=>x.ok).length/a.length*100):null};
 // 1 Graham
 {const c=[chk('P/E ≤ 15',m.pe==null?null:m.pe>0&&m.pe<=15,f(m.pe,'x')),chk('P/B ≤ 1,5',m.pb==null?null:m.pb<=1.5,f(m.pb,'x')),chk('P/E × P/B ≤ 22,5',m.pe==null||m.pb==null?null:m.pe>0&&m.pe*m.pb<=22.5,m.pe&&m.pb?(m.pe*m.pb).toFixed(1):'—'),chk('Liquidez corrente ≥ 2',m.cr==null?null:m.cr>=2,f(m.cr,'x')),chk('Dívida/capital ≤ 1',m.de==null?null:m.de<=1,f(m.de,'x')),chk('Lucros a crescer (5 anos)',m.epsG5==null?null:m.epsG5>0,f(m.epsG5,'%')),chk('Paga dividendos',m.dy==null?null:m.dy>0,f(m.dy,'%'))];
  L.push({n:'Investimento em Valor (Benjamin Graham)',o:'Comprar empresas sólidas por um preço abaixo do seu valor, com "margem de segurança". Foi o mestre de Warren Buffett.',res:'Ações "baratas" (preço baixo face ao valor contabilístico) tiveram retornos médios mais altos do que as "caras" nos EUA entre 1963 e 1990.',refs:[{t:'Graham, B. (1949). The Intelligent Investor. Harper & Brothers.'},{t:'Fama & French (1992), Journal of Finance.',doi:'10.1111/j.1540-6261.1992.tb04398.x'}],c,score:pct(c)})}
 // 2 Greenblatt
 {const c=[chk('Rendimento dos lucros (1/P·E) ≥ 8%',m.ey==null?null:m.ey>=8,f(m.ey,'%')),chk('Retorno sobre capital investido ≥ 20%',m.roi==null?null:m.roi>=20,f(m.roi,'%'))];
  L.push({n:'Fórmula Mágica (Joel Greenblatt)',o:'Comprar boas empresas (que rendem muito sobre o capital investido) a preços baratos (lucro alto face ao preço).',res:'No livro, o autor reporta um retorno médio de 30,8% ao ano entre 1988 e 2004, contra 12,4% do índice S&P 500. Aqui usa-se uma versão aproximada (1/P·E e ROI).',refs:[{t:'Greenblatt, J. (2005). The Little Book That Beats the Market. Wiley.'}],c,score:avg([lin(m.ey,2,10),lin(m.roi,5,25)])})}
 // 3 Piotroski
 {const roa=series(d,['roa']),cr=series(d,['currentRatio']),gm=series(d,['grossMargin']),lev=series(d,['longtermDebtTotalAsset','totalDebtToTotalAsset','totalDebtToEquity']),at=series(d,['assetTurnoverTTM','assetTurnover']),cf=series(d,['fcfMargin','cashFlowPerShare','fcfPerShareTTM']);
  const up=a=>a&&a.length>1?a[0]>a[1]:null,dn=a=>a&&a.length>1?a[0]<a[1]:null;
  const c=[chk('Lucro positivo (ROA > 0)',roa?roa[0]>0:m.roa!=null?m.roa>0:null,roa?f(roa[0]*100,'%'):f(m.roa,'%')),chk('ROA a melhorar face ao ano anterior',up(roa),''),chk('Fluxo de caixa positivo',cf?cf[0]>0:null,''),chk('Dívida a diminuir',dn(lev),''),chk('Liquidez a melhorar',up(cr),''),chk('Margem bruta a melhorar',up(gm),''),chk('Eficiência (rotação de ativos) a melhorar',up(at),'')];
  L.push({n:'F-Score (Joseph Piotroski)',o:'Nota de 0 a 9 que verifica se a saúde financeira da empresa está a melhorar de ano para ano. Aqui usam-se os critérios disponíveis nos dados grátis.',res:'Entre ações baratas, as de nota alta superaram a média em cerca de 7,5% ao ano (EUA, 1976–1996).',refs:[{t:'Piotroski (2000), Journal of Accounting Research.',doi:'10.2307/2672906'}],c,score:pct(c)})}
 // 4 Lynch
 {const c=[chk('PEG ≤ 1',m.peg==null?null:m.peg<=1,f(m.peg)),chk('Crescimento do lucro entre 10% e 30%/ano',m.epsG5==null?null:m.epsG5>=10&&m.epsG5<=30,f(m.epsG5,'%')),chk('Dívida/capital ≤ 0,8',m.de==null?null:m.de<=0.8,f(m.de,'x'))];
  const gS=m.epsG5==null?null:m.epsG5>=10&&m.epsG5<=30?100:m.epsG5>30?60:lin(m.epsG5,0,10);
  L.push({n:'Crescimento a Preço Razoável – GARP (Peter Lynch)',o:'Comprar empresas que crescem bem, mas sem pagar demasiado por esse crescimento (PEG baixo).',res:'Lynch geriu o fundo Fidelity Magellan com cerca de 29% de retorno médio anual entre 1977 e 1990.',refs:[{t:'Lynch, P. (1989). One Up on Wall Street. Simon & Schuster.'}],c,score:avg([lin(m.peg,2.5,0.8),gS,lin(m.de,2,0.3)])})}
 // 5 Qualidade
 {const roe=series(d,['roe']);const stab=roe&&roe.length>=3?roe.slice(0,5).every(v=>v>0.10):null;
  const c=[chk('ROE ≥ 15%',m.roe==null?null:m.roe>=15,f(m.roe,'%')),chk('Margem bruta ≥ 40%',m.grossM==null?null:m.grossM>=40,f(m.grossM,'%')),chk('Margem líquida ≥ 10%',m.netM==null?null:m.netM>=10,f(m.netM,'%')),chk('Dívida/capital ≤ 0,5',m.de==null?null:m.de<=0.5,f(m.de,'x')),chk('ROE acima de 10% em todos os últimos anos',stab,'')];
  L.push({n:'Qualidade (estilo Warren Buffett)',o:'Comprar empresas excelentes: muito rentáveis, estáveis e com pouca dívida, e mantê-las muito tempo.',res:'Estudos mostram que os retornos da Berkshire Hathaway se explicam em grande parte por comprar ações seguras, baratas e de alta qualidade; ações de "qualidade" superaram as de "lixo" em vários países.',refs:[{t:'Frazzini, Kabiller & Pedersen (2018), "Buffett\'s Alpha", Financial Analysts Journal.',doi:'10.2469/faj.v74.n4.3'},{t:'Asness, Frazzini & Pedersen (2019), "Quality Minus Junk", Review of Accounting Studies.',doi:'10.1007/s11142-018-9470-2'}],c,score:avg([lin(m.roe,5,25),lin(m.grossM,20,60),lin(m.netM,0,20),lin(m.de,1.5,0.2),stab==null?null:stab?100:30])})}
 // 6 Momentum
 {const c=[chk('Subiu nos últimos 12 meses',m.r52==null?null:m.r52>0,f(m.r52,'%')),chk('Subiu nos últimos 6 meses',m.r26==null?null:m.r26>0,f(m.r26,'%')),chk('Está a menos de 10% do máximo do ano',pHigh==null?null:pHigh>=90,f(pHigh,'%'))];
  L.push({n:'Momentum (Jegadeesh & Titman)',o:'Comprar ações que têm subido e evitar as que têm descido. É uma estratégia de curto/médio prazo (3–12 meses).',res:'Comprar as ações que mais subiram e vender as que mais desceram rendeu cerca de 1% ao mês (EUA, 1965–1989). Ações perto do máximo de 52 semanas também tiveram melhor desempenho.',refs:[{t:'Jegadeesh & Titman (1993), Journal of Finance.',doi:'10.1111/j.1540-6261.1993.tb04702.x'},{t:'George & Hwang (2004), Journal of Finance.',doi:'10.1111/j.1540-6261.2004.00695.x'}],c,score:avg([lin(m.r52,-10,40),lin(m.r26,-5,20),lin(pHigh,70,98)])})}
 // 7 Baixa volatilidade
 {const c=[chk('Beta ≤ 0,8 (mais estável que o mercado)',m.beta==null?null:m.beta<=0.8,f(m.beta))];
  L.push({n:'Baixa Volatilidade',o:'Preferir ações que oscilam pouco. Contra a intuição, não renderam menos do que as arriscadas.',res:'Nos EUA (1968–2008), as ações menos voláteis tiveram retornos superiores às mais voláteis, com muito menos risco.',refs:[{t:'Baker, Bradley & Wurgler (2011), Financial Analysts Journal.',doi:'10.2469/faj.v67.n1.4'}],c,score:lin(m.beta,1.6,0.6)})}
 // 8 Dividendos
 {const pays=m.dy>0;const c=[chk('Rendimento de dividendo ≥ 2%',m.dy==null?null:m.dy>=2,f(m.dy,'%')),chk('Paga menos de 70% do lucro (sustentável)',!pays||m.payout==null?null:m.payout>0&&m.payout<=70,f(m.payout,'%')),chk('Dividendo a crescer (5 anos)',!pays||m.divG5==null?null:m.divG5>0,f(m.divG5,'%'))];
  L.push({n:'Dividendos (rendimento)',o:'Comprar empresas que distribuem parte dos lucros em dinheiro aos acionistas, de forma sustentável e crescente.',res:'Historicamente, empresas que distribuem mais dividendos tiveram crescimento de lucros futuro mais alto, não mais baixo.',refs:[{t:'Arnott & Asness (2003), Financial Analysts Journal.',doi:'10.2469/faj.v59.n1.2498'}],c,score:m.dy==null?null:!pays?0:avg([lin(m.dy,0.5,4),m.payout==null?null:m.payout<=0?0:lin(m.payout,110,50),lin(m.divG5,-5,10)])})}
 return L}

/* ================= cenários com base nas notícias ================= */
function outlook(d){
 const g=id=>d.F.find(x=>x.id===id)?.score;
 const parts=[[d.nc.score,0.35],[d.ns.score,0.15],[g('anal')!=null?(g('anal')-50)*2:null,0.2],[g('mom')!=null?(g('mom')-50)*2:null,0.15],[g('surp')!=null?(g('surp')-50)*2:null,0.15]].filter(x=>x[0]!=null);
 const tw=parts.reduce((a,x)=>a+x[1],0);const s=tw?Math.round(parts.reduce((a,x)=>a+x[0]*x[1],0)/tw):null;
 const conf=d.nc.n>=15&&parts.length>=4?'média':d.nc.n>=5?'baixa a média':'baixa';
 const lab=s==null?'Sem dados suficientes':s>20?'Positiva':s<-20?'Negativa':'Neutra / incerta';
 const tone=v=>v>15?'positivo':v<-15?'negativo':'misto';
 let txt=[];
 if(d.nc.score!=null)txt.push(`As notícias da empresa nos últimos 14 dias têm um tom <b>${tone(d.nc.score)}</b> (${d.nc.score}).`);
 if(d.ns.score!=null)txt.push(`O setor (concorrentes: ${d.peers.join(', ')}) tem um tom <b>${tone(d.ns.score)}</b> (${d.ns.score}).`);
 if(g('anal')!=null)txt.push(`Os analistas estão ${g('anal')>=60?'otimistas':g('anal')>=40?'divididos':'pessimistas'}.`);
 if(g('mom')!=null)txt.push(`O preço está numa tendência ${g('mom')>=60?'de subida':g('mom')>=40?'lateral':'de descida'}.`);
 if(s!=null){if(s>20)txt.push('<b>O que pode acontecer:</b> se o tom positivo se mantiver, é mais provável o preço continuar a subir nas próximas semanas. Atenção: grande otimismo já pode estar refletido no preço.');
  else if(s<-20)txt.push('<b>O que pode acontecer:</b> há maior probabilidade de pressão de descida no curto prazo. Estudos mostram que pessimismo excessivo nas notícias pode também ser seguido de recuperação parcial.');
  else txt.push('<b>O que pode acontecer:</b> os sinais estão divididos; é provável que o preço oscile sem direção clara até haver notícias decisivas (ex: próximos resultados).')}
 return{s,lab,conf,txt}}


/* ================= guardar e sincronizar (Firebase opcional) ================= */
let syncOn=false,pushT,started=false;
function save(){DB.updated=Date.now();LS.set('so_db',DB);KEY=DB.key;syncPush()}
function syncPush(){if(!syncOn)return;clearTimeout(pushT);pushT=setTimeout(()=>window.firebaseBridge.saveData(JSON.parse(JSON.stringify(DB))).then(()=>setSync('ok')).catch(e=>{setSync('erro');toast('Não foi possível guardar na nuvem ('+(e.code||e.message)+')')}),800)}
function setSync(st){const el=$('#tb-sync');el.classList.remove('ok','local');el.classList.add(st==='ok'?'ok':'local');el.querySelector('span').textContent=st==='ok'?'sincronizado':st==='erro'?'erro na nuvem':'só neste dispositivo';const c=$('#cfg-sync');if(c)c.innerHTML=st==='ok'?'✔ Ligado à nuvem: os dados estão iguais em todos os teus dispositivos.':st==='erro'?'⚠️ Erro a ligar à nuvem. A usar os dados deste dispositivo.':(window.firebaseBridge?.configured?'Estás a usar a app sem login: os dados ficam só neste dispositivo.':'A nuvem ainda não está configurada: os dados ficam só neste dispositivo.')}
function startAuth(){
 const fb=window.firebaseBridge;
 if(!fb||!fb.configured||LS.get('so_local',false)){$('#login-overlay').style.display='none';setSync('local');start();return}
 fb.onAuthChanged(u=>{if(u){$('#login-overlay').style.display='none';attach()}else{$('#login-overlay').style.display='flex'}});
}
function attach(){
 syncOn=true;setSync('ok');
 window.firebaseBridge.subscribe(snap=>{const r=snap.exists()?snap.data():null;
  if(r&&(r.updated||0)>(DB.updated||0)){DB=normDB(r);LS.set('so_db',DB);KEY=DB.key;$('#cfg-key').value=KEY;if(started){renderAll();if(KEY&&!timers.length)boot()}}
  else if(!r||(DB.updated||0)>(r.updated||0))syncPush();
  setSync('ok');if(!started)start()},
 e=>{syncOn=false;setSync('erro');toast('Sem acesso à nuvem ('+(e.code||'erro')+'). A usar os dados deste dispositivo.');if(!started)start()});
}
$('#login-btn').addEventListener('click',()=>{const e=$('#login-email').value.trim(),p=$('#login-password').value;$('#login-error').style.display='none';window.firebaseBridge.signIn(e,p).catch(err=>{$('#login-error').textContent='Não foi possível entrar ('+(err.code||'erro')+'). Confirma o email e a password.';$('#login-error').style.display='block'})});
$('#login-local-only').addEventListener('click',e=>{e.preventDefault();LS.set('so_local',true);$('#login-overlay').style.display='none';setSync('local');start()});
$('#btn-logout').addEventListener('click',()=>{if(LS.get('so_local',false)){LS.set('so_local',false);location.reload()}else if(window.firebaseBridge?.configured)window.firebaseBridge.signOut().then(()=>location.reload());else toast('A nuvem ainda não está configurada')});

/* ================= câmbio (BCE, via Frankfurter) e S&P 500 ================= */
let FX={EUR:1},SPY={q:null,r52:null,ts:0};
async function loadFX(){for(const u of['https://api.frankfurter.dev/v1/latest?base=EUR','https://api.frankfurter.app/latest?from=EUR']){try{const r=await fetch(u);if(r.ok){const j=await r.json();FX={EUR:1,...j.rates};return}}catch(e){}}}
function eur(v,cur){if(v==null||isNaN(v))return null;cur=(cur||'USD').toUpperCase();if(cur==='GBX'){v/=100;cur='GBP'}if(cur==='EUR')return v;return FX[cur]?v/FX[cur]:null}
async function loadSPY(){if(SPY.q&&Date.now()-SPY.ts<3600e3)return;const q=await safe(api('quote',{symbol:'SPY'}));const m=await safe(api('stock/metric',{symbol:'SPY',metric:'all'}));SPY={q:q?.c?q:SPY.q,r52:pick(m?.metric,['52WeekPriceReturnDaily']),ts:Date.now()}}

/* ================= análise extra: prazos, sinal, resumo simples ================= */
const HZ=['Anos','1 a 3 anos','1 ano','Anos','Anos','3 a 12 meses','Anos','Anos'];
const joinPT=a=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+' e '+a[a.length-1];
async function loadCal(s){const r=await safe(api('calendar/earnings',{from:day(0),to:new Date(Date.now()+120*864e5).toISOString().slice(0,10),symbol:s}));const e=(r?.earningsCalendar||[]).filter(x=>x.symbol===s&&x.date>=today()).sort((a,b)=>a.date.localeCompare(b.date))[0];if(CACHE[s])CACHE[s].cal=e||null}
async function analyseFull(s){await loadAll(s);await loadCal(s);postAnalyse(s);save()}
async function ensure(s,force){if(force||!CACHE[s]?.out||Date.now()-CACHE[s].ts>3600e3)await analyseFull(s);return CACHE[s]}
function horizons(d){
 const st=d.ST,longIdx=[0,1,2,3,4,6].concat(d.m.dy>0?[7]:[]);
 d.long=avg(longIdx.map(i=>st[i].score));
 const mom=st[5].score,news=d.out.s==null?null:Math.round((d.out.s+100)/2),an=d.F.find(x=>x.id==='anal').score,su=d.F.find(x=>x.id==='surp').score;
 d.short=avg([mom,mom,news,an,su]);
}
function signal(d){
 const inv=d.ST.filter(x=>x.score>=65).length,neg=d.out.s!=null&&d.out.s<-20,pos=d.out.s!=null&&d.out.s>20,g=d.global;
 if(g==null)return{k:'n',t:'Sem dados suficientes',x:'A Finnhub não devolveu indicadores suficientes para esta empresa.'};
 if(g>=65&&inv>=4&&!neg)return{k:'g',t:'Sinal forte para investir',x:`Os três sinais concordam: nota boa (${g}), ${inv} de 8 estratégias dizem "Investir" e as notícias não são negativas.`};
 if(g<45&&inv<=1&&!pos)return{k:'r',t:'Sinal forte para evitar',x:`Os três sinais concordam: nota baixa (${g}), só ${inv} estratégia${inv===1?'':'s'} a favor e as notícias não ajudam.`};
 if(g>=65){const r=[];if(inv<4)r.push(`só ${inv} de 8 estratégias concordam`);if(neg)r.push('as notícias recentes são negativas');return{k:'a',t:'Sinal misto: não decidas só pela nota',x:`A nota é boa (${g}), mas ${joinPT(r)}. Confirma antes de decidir.`}}
 if(g<45){const r=[];if(inv>1)r.push(`${inv} estratégias são favoráveis`);if(pos)r.push('as notícias são positivas');return{k:'a',t:'Sinal misto',x:`A nota é baixa (${g}), mas ${joinPT(r)}. A situação pode estar a mudar: acompanha.`}}
 return{k:'a',t:'Sem sinal claro',x:`Nota intermédia (${g}) e ${inv} de 8 estratégias a favor. O melhor é aguardar por sinais mais claros.`};
}
function plain(d){
 const L={val:['está barata','está cara'],rent:['é muito rentável','tem pouca rentabilidade'],cresc:['está a crescer bem','está a crescer pouco'],saude:['tem contas sólidas','tem dívida ou liquidez a vigiar'],mom:['o preço está a subir','o preço está a cair'],risco:['oscila pouco','oscila muito']};
 const g=[],b=[];d.F.forEach(x=>{const l=L[x.id];if(!l||x.score==null)return;if(x.score>=65)g.push(l[0]);else if(x.score<45)b.push(l[1])});
 let t=(d.p.name||d.s)+(g.length?' '+joinPT(g):'')+(b.length?(g.length?', mas ':' ')+joinPT(b):'');if(!g.length&&!b.length)t+=' tem indicadores medianos';
 return t+'.';
}
const weekKey=()=>{const n=new Date(),s=new Date(n.getFullYear(),0,1);return n.getFullYear()+'-'+Math.ceil(((n-s)/864e5+s.getDay()+1)/7)};

/* ================= alertas ================= */
let NEW=[];
function addAlert(id,s,k,t,x){if(DB.alerts.some(a=>a.id===id))return;const a={id,s,k,t,x,ts:Date.now(),read:false};DB.alerts.unshift(a);DB.alerts=DB.alerts.slice(0,150);NEW.push(a)}
function flushAlerts(){if(!NEW.length)return;
 if(DB.cfg.notify&&'Notification' in window&&Notification.permission==='granted')NEW.slice(0,3).forEach(a=>{try{new Notification('StockOption'+(a.s?' · '+a.s:''),{body:a.t,icon:'icon-192.png'})}catch(e){}});
 NEW=[];save();renderBadge();if(VIEW==='alertas')renderAlertas();if(VIEW==='painel')renderPainel()}
function postAnalyse(s){
 const d=CACHE[s];if(!d?.out)return;horizons(d);d.sig=signal(d);d.plain=plain(d);
 const H=DB.hist[s]=DB.hist[s]||{},dates=Object.keys(H).sort(),prev=dates.filter(x=>x<today()).pop(),wk=weekKey();
 if(d.global!=null){H[today()]=d.global;if(dates.length>400)delete H[dates[0]]}
 if(prev&&d.global!=null){const a=verdict(H[prev]).t,b=verdict(d.global).t;if(a!==b)addAlert(`${s}-v-${today()}`,s,b==='Investir'?'g':b==='Não investir'?'r':'a',`${s} passou de "${a}" para "${b}"`,`A nota mudou de ${H[prev]} para ${d.global}. Vê o que mudou nos Fatores.`)}
 if(d.sig.k==='g'||d.sig.k==='r')addAlert(`${s}-sig-${d.sig.k}-${wk}`,s,d.sig.k,`${s}: ${d.sig.t}`,d.sig.x);
 else if(d.global>=65)addAlert(`${s}-mix-${wk}`,s,'a',`${s}: ${d.sig.t}`,d.sig.x);
 if(d.short!=null&&d.long!=null&&Math.abs(d.short-d.long)>=25){const gs=d.short>d.long;addAlert(`${s}-hz-${gs?'s':'l'}-${wk}`,s,'i',`${s}: ${gs?'boa para meses, não para anos':'boa para anos, não para meses'}`,gs?`Curto prazo ${d.short} contra longo prazo ${d.long}. A tendência e as notícias estão boas, mas as estratégias de longo prazo (Graham, Buffett…) não concordam. Serve mais a quem pensa em meses.`:`Longo prazo ${d.long} contra curto prazo ${d.short}. Os fundamentos são bons, mas o momento (tendência e notícias) não. Serve mais a quem pensa em anos e aguenta oscilações.`)}
 if(d.cal){const n=Math.round((new Date(d.cal.date)-new Date(today()))/864e5);if(n>=0&&n<=7)addAlert(`${s}-earn-${d.cal.date}`,s,'i',`${s} apresenta resultados ${n===0?'hoje':n===1?'amanhã':'daqui a '+n+' dias'}`,`Data: ${new Date(d.cal.date).toLocaleDateString('pt-PT')}${d.cal.hour==='bmo'?' (antes da abertura da bolsa)':d.cal.hour==='amc'?' (depois do fecho da bolsa)':''}. É normal o preço mexer muito nesses dias.`)}
 if(d.nc.n>=5&&d.nc.score<=-30)addAlert(`${s}-news-${today()}`,s,'r',`${s}: notícias muito negativas`,`O tom das ${d.nc.n} notícias recentes está em ${d.nc.score} (de −100 a +100). Vê o separador Notícias e cenários.`);
 flushAlerts();
}
function pfStats(){
 const rows=DB.pf.map(p=>{const d=CACHE[p.s]?.out?CACHE[p.s]:null,cur=d?.p?.currency||p.cur||DB.sum[p.s]?.cur||'USD',q=QUOTES[p.s]||d?.q||{},px=q.c??null,val=px!=null?px*p.qty:null,cost=p.price*p.qty;
  return{p,d,cur,px,val,cost,gain:val!=null?val-cost:null,gp:val!=null&&cost?(val-cost)/cost*100:null,valE:eur(val??cost,cur),costE:eur(cost,cur),ind:d?.p?.finnhubIndustry||DB.sum[p.s]?.ind||'Outro'}});
 const tv=rows.reduce((s,r)=>s+(r.valE||0),0),tc=rows.reduce((s,r)=>s+(r.costE||0),0);
 rows.forEach(r=>r.w=tv?(r.valE||0)/tv*100:0);
 const sec={};rows.forEach(r=>sec[r.ind]=(sec[r.ind]||0)+(r.valE||0));
 let spyW=0,spyT=0,myT=0;rows.forEach(r=>{if(r.p.spy0&&SPY.q?.c&&r.gp!=null){const w=r.costE||0;spyT+=w*(SPY.q.c/r.p.spy0-1)*100;myT+=w*r.gp;spyW+=w}});
 return{rows,tv,tc,sec,vsMe:spyW?myT/spyW:null,vsSpy:spyW?spyT/spyW:null};
}
function pfAlerts(){const st=pfStats(),wk=weekKey();if(!st.rows.length)return;
 st.rows.forEach(r=>{if(DB.pf.length>1&&r.w>25)addAlert(`pf-conc-${r.p.s}-${wk}`,r.p.s,'a',`${r.p.s} pesa ${f(r.w,'%')} da tua carteira`,'Ter mais de 25% numa só empresa aumenta o risco. Diversificar reduz o risco sem reduzir necessariamente o retorno esperado (Markowitz, 1952).');
  if(r.gp!=null&&r.gp<=-20&&r.d&&r.d.global!=null&&r.d.global<45)addAlert(`pf-loss-${r.p.s}-${wk}`,r.p.s,'r',`${r.p.s}: perda de ${f(r.gp,'%')} e nota fraca`,`A empresa está com nota ${r.d.global}. Decide pelo que esperas daqui para a frente, não pelo preço a que compraste.`);
  if(r.gp!=null&&r.gp>=30&&r.d&&r.d.global!=null&&r.d.global<45)addAlert(`pf-gain-${r.p.s}-${wk}`,r.p.s,'a',`${r.p.s}: ganho de ${f(r.gp,'%')} com nota fraca`,'Podes vender parte e garantir esse ganho.')});
 if(DB.pf.length>1&&st.tv)Object.entries(st.sec).forEach(([k,v])=>{const w=v/st.tv*100;if(w>40)addAlert(`pf-sec-${k}-${wk}`,'','a',`${f(w,'%')} da carteira está num só setor (${k})`,'Se esse setor tiver um mau momento, a carteira toda sofre. Considera empresas de outros setores.')});
 flushAlerts();
}

/* ================= navegação (igual ao PerFin) ================= */
const MS_ICON={};
document.querySelectorAll('.navlist button[data-view]').forEach(b=>{MS_ICON[b.dataset.view]=b.querySelector('svg').outerHTML.replace(/width="20" height="20"/,'width="26" height="26"')});
function switchView(v){VIEW=v;
 document.querySelectorAll('.navlist button[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===v));
 document.querySelectorAll('.view').forEach(s=>s.classList.toggle('active',s.dataset.v===v));
 closeMoreSheet();window.scrollTo(0,0);renderView();
}
function renderView(){({painel:renderPainel,carteira:renderCarteira,empresa:renderEmpresa,alertas:renderAlertas,comparar:renderComparar})[VIEW]?.()}
function renderAll(){renderBadge();renderView()}
document.querySelectorAll('.navlist button[data-view]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
function openMoreSheet(){
 const g=$('#ms-grid'),un=DB.alerts.filter(a=>!a.read).length;
 g.innerHTML=[...document.querySelectorAll('.navlist button[data-view]')].map(b=>`<button type="button" data-v="${b.dataset.view}" class="${b.dataset.view===VIEW?'on':''}"><i>${MS_ICON[b.dataset.view]}</i><span>${b.querySelector('.nl').textContent}${b.dataset.view==='alertas'&&un?` (${un})`:''}</span></button>`).join('');
 g.querySelectorAll('button').forEach(b=>b.onclick=()=>switchView(b.dataset.v));
 const sh=$('#more-sheet');sh.classList.add('show');sh.setAttribute('aria-hidden','false');
}
function closeMoreSheet(){const sh=$('#more-sheet');sh.classList.remove('show');sh.setAttribute('aria-hidden','true')}
$('#more-sheet .ms-scrim').addEventListener('click',closeMoreSheet);
$('#bottom-nav button').addEventListener('click',openMoreSheet);
$('#so-bell').addEventListener('click',()=>switchView('alertas'));
function renderBadge(){const n=DB.alerts.filter(a=>!a.read).length;$('#nav-alert-dot').style.display=n?'':'none';$('#so-bell-n').textContent=n;$('#so-bell-n').style.display=n?'':'none'}

/* ================= cotações ================= */
const allSyms=()=>[...new Set([...DB.wl,...DB.pf.map(p=>p.s)])];
async function refreshQuotes(){
 if(!KEY)return;
 for(const s of allSyms()){const q=await safe(api('quote',{symbol:s}));if(q&&q.c){QUOTES[s]=q;if(CACHE[s])CACHE[s].q=q;if(Math.abs(q.dp)>=5)addAlert(`${s}-mv-${today()}`,s,q.dp>0?'g':'r',`${s} ${q.dp>0?'sobe':'desce'} ${f(Math.abs(q.dp),'%')} hoje`,'Um movimento forte num só dia. Vê as notícias para perceber porquê antes de reagir.')}}
 const sq=await safe(api('quote',{symbol:'SPY'}));if(sq?.c)SPY.q=sq;
 flushAlerts();
 if(VIEW==='painel')renderPainel();if(VIEW==='carteira')renderCarteira();if(VIEW==='empresa'&&CUR&&CACHE[CUR])renderHead();
 status('Última atualização: '+new Date().toLocaleTimeString('pt-PT',{hour:'2-digit',minute:'2-digit'}));
}

/* ================= painel ================= */
const kpi=(l,v,s)=>`<div class="kpi"><div class="k-lbl">${l}</div><div class="k-val">${v}</div><div class="k-sub">${s}</div></div>`;
const KCOL={g:'inc',r:'exp',a:'warn',i:'neu',n:'neu'};
const alertRow=a=>`<div class="lr so-nr ${KCOL[a.k]}${a.read?' so-read':''}"><div class="lr-dot">${a.k==='g'?'↑':a.k==='r'?'↓':a.k==='a'?'!':'i'}</div><div class="lr-main"><div class="lr-t" style="white-space:normal;">${esc(a.t)}</div><div class="lr-s" style="white-space:normal;">${esc(a.x)}</div><div class="micro">${new Date(a.ts).toLocaleString('pt-PT',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}${a.s?` · <a href="#" onclick="event.preventDefault();openCo(${tick(a.s)})">ver ${esc(a.s)}</a>`:''}</div></div></div>`;
function renderPainel(){
 const st=pfStats(),un=DB.alerts.filter(a=>!a.read);
 $('#p-kpis').innerHTML=kpi('Empresas seguidas',DB.wl.length,'escolhidas por ti')+kpi('A tua carteira',fe(st.tv),DB.pf.length?`${sg(st.tv-st.tc)}${fe(st.tv-st.tc)} desde a compra`:'ainda sem compras')+kpi('Alertas por ler',un.length,un.length?'vê em baixo':'está tudo em dia');
 $('#p-alerts').innerHTML=un.length?un.slice(0,4).map(alertRow).join('')+`<div style="margin-top:10px;"><button class="btn small secondary" onclick="switchView('alertas')">Ver todos os alertas</button></div>`:'<div class="empty" style="padding:16px;">Sem alertas novos.</div>';
 $('#p-list').innerHTML=DB.wl.length?DB.wl.map(s=>{const q=QUOTES[s],sm=DB.sum[s],d=CACHE[s]?.out?CACHE[s]:null,cls=!q?'neu':q.dp>=0?'inc':'exp';
  return `<div class="lr so-lr ${cls}" onclick="openCo(${tick(s)})"><div class="lr-dot">${esc(s[0])}</div><div class="lr-main"><div class="lr-t">${esc(s)} <span class="lr-note">· ${esc(sm?.name||'')}</span></div><div class="lr-s so-tags">${sm?badge(sm.score):'<span class="so-badge so-n">a analisar…</span>'}${d?hzb('Meses',d.short)+hzb('Anos',d.long):''}</div></div>
  <div class="lr-amt"><b>${q?f(q.c,'$'):'…'}</b><small>${q?sg(q.dp)+f(q.dp,'%')+' hoje':''}</small></div><div class="lr-act"><button class="icon-btn" title="Remover" onclick="event.stopPropagation();rmT(${tick(s)})">✕</button></div></div>`}).join(''):'<div class="empty">Ainda não adicionaste empresas. Procura uma em cima.</div>';
}
let sT;$('#q').addEventListener('input',()=>{clearTimeout(sT);sT=setTimeout(search,400)});
async function search(){
 const q=$('#q').value.trim();if(!q){$('#sres').innerHTML='';return}
 if(!KEY){$('#sres').innerHTML='<div class="helptext">Primeiro guarda a tua chave em Configuração &amp; Guia.</div>';return}
 const r=await safe(api('search',{q}));
 $('#sres').innerHTML=(r?.result||[]).slice(0,8).map(x=>`<button type="button" class="so-sr" onclick="addT(${tick(x.symbol)})"><b>${esc(x.symbol)}</b> · ${esc(x.description)}</button>`).join('')||'<div class="helptext">Sem resultados.</div>';
}
function addT(s){if(!DB.wl.includes(s)){DB.wl.push(s);save()}$('#q').value='';$('#sres').innerHTML='';openCo(s)}
function rmT(s){DB.wl=DB.wl.filter(x=>x!==s);save();renderPainel()}

/* ================= alertas (página) ================= */
function renderAlertas(){
 const a=DB.alerts;$('#a-list').innerHTML=a.length?a.map(alertRow).join(''):'<div class="empty">Ainda não há alertas. Aparecem aqui quando algo importante muda nas tuas empresas ou na tua carteira.</div>';
 if(a.some(x=>!x.read)){a.forEach(x=>x.read=true);setTimeout(()=>{save();renderBadge()},1500)}
}
$('#a-clear').addEventListener('click',()=>{DB.alerts=[];save();renderAlertas();renderBadge()});

/* ================= carteira ================= */
function posAdvice(r){
 const d=r.d;if(!d)return{t:'A analisar…',c:'so-n',why:[]};
 const s=d.global,o=d.out.s??0,why=[];let t,c;
 if(s==null)return{t:'Sem dados suficientes',c:'so-n',why:['A Finnhub não devolveu indicadores para esta empresa (no plano grátis acontece sobretudo fora dos EUA).']};
 if(s>=65&&o>=-20){t='Manter · pode reforçar';c='so-g';why.push(`A empresa tem boa nota (${s}) e as notícias não são negativas.`)}
 else if(s>=45&&o>=-20){t='Manter e acompanhar';c='so-a';why.push(`Nota intermédia (${s}): sem sinais fortes para comprar mais nem para vender.`)}
 else if(s>=45){t='Manter com cautela';c='so-a';why.push(`Nota razoável (${s}), mas as notícias e a tendência recentes são negativas (${o}). Acompanha de perto.`)}
 else if(o>20){t='Rever: sinais mistos';c='so-a';why.push(`Os indicadores são fracos (${s}), mas as notícias estão positivas (${o}). Confirma se a melhoria é real antes de decidir.`)}
 else{t='Considerar vender';c='so-r';why.push(`Indicadores fracos (${s}) e sem notícias positivas a compensar (${o}).`)}
 why.push(`<b>${d.sig.t}.</b> ${d.sig.x}`);
 if(d.short!=null&&d.long!=null)why.push(`Para os próximos meses: <b>${hzv(d.short).t}</b> (${d.short}). Para os próximos anos: <b>${hzv(d.long).t}</b> (${d.long}).`);
 if(r.gp!=null&&r.gp>=30&&s<45)why.push(`Tens um ganho de ${f(r.gp,'%')}: podes vender parte e garantir esse ganho.`);
 if(r.gp!=null&&r.gp<0&&c==='so-r')why.push('Está em perda, mas o preço a que compraste não deve pesar na decisão. Os investidores tendem a manter tempo demais o que perde e a vender cedo demais o que ganha (efeito disposição).');
 if(r.gp!=null&&r.gp>0&&c==='so-g')why.push('Está a ganhar e os fundamentos continuam bons. Vender só por estar a ganhar é um erro comum (efeito disposição).');
 const th=d.nc?.themes?.[0];if(th)why.push(`Tema mais falado nas notícias: <b>${th.k}</b> (${th.n} notícias, tom ${th.s>15?'positivo':th.s<-15?'negativo':'misto'}).`);
 if(d.cal)why.push(`Próximos resultados: <b>${new Date(d.cal.date).toLocaleDateString('pt-PT')}</b>.`);
 return{t,c,why};
}
const PAL=['#3D6B8C','#1F8B5C','#C98A2E','#A85C82','#B14A3E','#6d4cff','#0e7490','#8C94A0'];
function donut(entries,total){let acc=0;const R=70,C=2*Math.PI*R;
 const segs=entries.map(([k,v],i)=>{const frac=v/total,seg=`<circle r="${R}" cx="95" cy="95" fill="none" stroke="${PAL[i%PAL.length]}" stroke-width="30" stroke-dasharray="${frac*C} ${C}" stroke-dashoffset="${-acc*C}" transform="rotate(-90 95 95)"/>`;acc+=frac;return seg}).join('');
 return `<div class="dn"><svg class="dn-svg" viewBox="0 0 190 190">${segs}</svg><div class="dn-leg">${entries.map(([k,v],i)=>`<div class="dn-row"><span class="dn-dot" style="background:${PAL[i%PAL.length]}"></span><span class="dn-name">${esc(k)}</span><span class="dn-val"><b>${f(v/total*100,'%')}</b><em>${fe(v)}</em></span></div>`).join('')}</div></div>`}
function renderCarteira(){
 if(!$('#c-list')||VIEW!=='carteira')return;
 const st=pfStats(),tg=st.tv-st.tc;
 $('#c-kpis').innerHTML=kpi('Valor atual',fe(st.tv),`${DB.pf.length} posições · em euros`)+kpi('Investido',fe(st.tc),'à taxa de câmbio de hoje')+kpi('Ganho / perda',`<span class="${tg>=0?'pos':'neg'}">${sg(tg)}${fe(tg)}</span>`,st.tc?sg(tg)+f(tg/st.tc*100,'%'):'—')+kpi('Contra o S&P 500',st.vsMe==null?'—':`<span class="${st.vsMe>=st.vsSpy?'pos':'neg'}">${sg(st.vsMe-st.vsSpy)}${f(st.vsMe-st.vsSpy,'%')}</span>`,st.vsMe==null?'mede-se a partir do registo':`tu ${sg(st.vsMe)}${f(st.vsMe,'%')} · índice ${sg(st.vsSpy)}${f(st.vsSpy,'%')}`);
 const secE=Object.entries(st.sec).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]);
 $('#c-sec').innerHTML=secE.length?donut(secE,st.tv)+'<p class="helptext">Se um setor passar de 40% da carteira, recebes um alerta.</p>':'<div class="empty" style="padding:16px;">Aparece quando registares compras.</div>';
 if(!DB.pf.length){$('#c-list').innerHTML='<div class="card"><div class="empty">Ainda não registaste nenhuma compra.</div></div>';return}
 $('#c-list').innerHTML=st.rows.map(r=>{const p=r.p,d=r.d,a=posAdvice(r),spy=p.spy0&&SPY.q?.c?(SPY.q.c/p.spy0-1)*100:null;
  return `<div class="card"><div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start;">
   <div><div class="card-title" style="margin:0 0 6px;">${esc(p.s)} <span class="lr-note" style="font-weight:500;font-size:15px;">${esc(d?.p?.name||DB.sum[p.s]?.name||'')}</span></div><span class="so-badge ${a.c}">${a.t}</span></div>
   <div class="row-actions"><button class="btn small secondary" onclick="openCo(${tick(p.s)})">Ver análise</button><button class="icon-btn" title="Editar" onclick="editP('${p.id}')">✎</button><button class="icon-btn" title="Remover" onclick="rmP('${p.id}')">✕</button></div></div>
   <div class="iv-kv" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr));">
    <div><span>Quantidade</span><b>${f(p.qty)}</b></div><div><span>Preço de compra</span><b>${f(p.price,'$')} ${esc(r.cur)}</b></div><div><span>Preço atual</span><b>${f(r.px,'$')} ${esc(r.cur)}</b></div>
    <div><span>Valor atual</span><b>${fe(r.valE)}</b></div><div><span>Ganho / perda</span><b class="${(r.gain??0)>=0?'pos':'neg'}">${r.gain!=null?sg(r.gp)+f(r.gp,'%'):'—'}</b></div><div><span>Peso na carteira</span><b>${f(r.w,'%')}</b></div>
    <div><span>S&amp;P 500 no mesmo período</span><b>${spy==null?'—':sg(spy)+f(spy,'%')}</b></div></div>
   ${a.why.length?`<ul class="wl-list" style="margin-top:14px;">${a.why.map(x=>`<li>${x}</li>`).join('')}</ul>`:''}
   <p class="so-ref">Comprado em ${p.date?new Date(p.date).toLocaleDateString('pt-PT'):'—'}. A comparação com o S&amp;P 500 conta a partir do dia em que registaste a compra na app. Referências: ${ref({t:'Shefrin & Statman (1985), Journal of Finance;',doi:'10.1111/j.1540-6261.1985.tb05002.x'})} ${ref({t:'Odean (1998), Journal of Finance;',doi:'10.1111/0022-1082.00072'})} ${ref({t:'Markowitz (1952), Journal of Finance.',doi:'10.1111/j.1540-6261.1952.tb01525.x'})}</p></div>`}).join('');
}
function resetForm(){EDIT=null;['c-sym','c-qty','c-price'].forEach(i=>$('#'+i).value='');$('#c-date').value=today();$('#c-add').textContent='Adicionar à carteira';$('#c-cancel').style.display='none';$('#c-form-t').textContent='Registar ação comprada'}
$('#c-add').addEventListener('click',async()=>{
 const s=$('#c-sym').value.trim().toUpperCase(),qty=+$('#c-qty').value,price=+$('#c-price').value,date=$('#c-date').value;
 if(!KEY){toast('Primeiro guarda a tua chave em Configuração & Guia');return}
 if(!s||!(qty>0)||!(price>0)){toast('Preenche o símbolo, a quantidade e o preço');return}
 if(EDIT){Object.assign(DB.pf.find(x=>x.id===EDIT),{s,qty,price,date})}else DB.pf.push({id:Date.now().toString(36),s,qty,price,date,spy0:SPY.q?.c||null});
 save();resetForm();renderCarteira();toast('Guardado');
 const q=await safe(api('quote',{symbol:s}));if(q?.c)QUOTES[s]=q;else toast('Não encontrei cotação para '+s+'. Confirma o símbolo.');
 await ensure(s);DB.pf.filter(x=>x.s===s).forEach(x=>{x.cur=CACHE[s]?.p?.currency||x.cur});save();pfAlerts();renderCarteira();
});
$('#c-cancel').addEventListener('click',resetForm);
function editP(id){const p=DB.pf.find(x=>x.id===id);EDIT=id;$('#c-sym').value=p.s;$('#c-qty').value=p.qty;$('#c-price').value=p.price;$('#c-date').value=p.date||'';$('#c-add').textContent='Guardar alterações';$('#c-cancel').style.display='';$('#c-form-t').textContent='Editar compra';window.scrollTo({top:0,behavior:'smooth'})}
function rmP(id){if(!window.confirm('Remover esta compra da carteira?'))return;DB.pf=DB.pf.filter(x=>x.id!==id);save();renderCarteira()}

/* ================= empresa ================= */
async function openCo(s){CUR=s;SUB='resumo';switchView('empresa');if(!CACHE[s]?.out||Date.now()-CACHE[s].ts>3600e3){$('#e-empty').style.display='none';$('#e-body').style.display='block';$('#e-head').innerHTML='<div class="card"><div class="empty">A analisar '+esc(s)+'… (pode demorar uns segundos)</div></div>';$('#e-tabs').innerHTML='';$('#e-content').innerHTML='';await ensure(s)}if(CUR===s&&VIEW==='empresa')renderEmpresa()}
const TABS=[['resumo','Resumo'],['fatores','Fatores'],['estrat','Estratégias'],['noticias','Notícias e cenários'],['grafico','Gráfico']];
function renderEmpresa(){
 const d=CACHE[CUR]?.out?CACHE[CUR]:null;$('#e-empty').style.display=d?'none':'block';$('#e-body').style.display=d?'block':'none';if(!d)return;
 renderHead();
 $('#e-tabs').innerHTML=TABS.map(([k,n])=>`<button class="${SUB===k?'active':''}" onclick="SUB='${k}';renderEmpresa()">${n}</button>`).join('');
 $('#e-content').innerHTML=({resumo:tResumo,fatores:tFatores,estrat:tEstrat,noticias:tNoticias,grafico:()=>'<div class="card"><div id="tv"></div><p class="so-ref">Gráfico em tempo real fornecido pela TradingView, comparado com o S&amp;P 500 (SPY).</p></div>'})[SUB](d);
 if(SUB==='grafico')tv();
}
function renderHead(){const d=CACHE[CUR];if(!d||!$('#e-head'))return;const q=QUOTES[CUR]||d.q||{},pe=eur(q.c,d.p.currency);
 $('#e-head').innerHTML=`<div class="hero"><div style="display:flex;gap:14px;align-items:center;min-width:0;">${d.p.logo?`<img class="so-logo" src="${esc(d.p.logo)}" alt="">`:''}<div style="min-width:0;"><div class="hero-label">${esc(d.p.finnhubIndustry||'')} · ${esc(CUR)}</div><div class="card-title" style="margin:0;font-size:24px;">${esc(d.p.name||CUR)}</div></div></div>
 <div><div class="hero-label">Preço (${esc(d.p.currency||'')})${d.p.currency&&d.p.currency!=='EUR'&&pe!=null?' · '+fe(pe):''}</div><div class="hero-value">${f(q.c,'$')}</div><div class="${q.dp>=0?'pos':'neg'}" style="font-weight:600;">${sg(q.dp)}${f(q.d,'$')} (${f(q.dp,'%')}) hoje</div></div>
 <div><div class="hero-label">Classificação geral</div><div style="font-size:18px;">${badge(d.global)}</div></div></div>`}
function histChart(s){const H=DB.hist[s]||{},k=Object.keys(H).sort();if(k.length<2)return '<div class="helptext" style="margin:0;">A nota começou a ser registada hoje. A partir de amanhã vês aqui a evolução.</div>';
 const W=600,Ht=150,x=i=>10+i*(W-20)/(k.length-1),y=v=>Ht-10-v*(Ht-20)/100,pts=k.map((d,i)=>`${x(i)},${y(H[d])}`).join(' ');
 return `<svg viewBox="0 0 ${W} ${Ht}" style="width:100%;height:auto;"><line x1="10" x2="${W-10}" y1="${y(65)}" y2="${y(65)}" stroke="var(--income)" stroke-dasharray="4 4" opacity=".6"/><line x1="10" x2="${W-10}" y1="${y(45)}" y2="${y(45)}" stroke="var(--expense)" stroke-dasharray="4 4" opacity=".6"/><polyline points="${pts}" fill="none" stroke="var(--paper)" stroke-width="2.5" stroke-linejoin="round"/>${k.map((d,i)=>`<circle cx="${x(i)}" cy="${y(H[d])}" r="3.5" fill="${col(H[d])}"><title>${new Date(d).toLocaleDateString('pt-PT')}: ${H[d]}</title></circle>`).join('')}</svg>
 <div class="pulse-axis"><span>${new Date(k[0]).toLocaleDateString('pt-PT')}</span><span>linhas: 65 (investir) e 45 (não investir)</span><span>${new Date(k[k.length-1]).toLocaleDateString('pt-PT')}</span></div>`}
function sigBox(d){const c={g:'so-g',r:'so-r',a:'so-a',n:'so-n'}[d.sig.k];return `<div class="so-sig ${c}"><b>${d.sig.t}</b><span>${d.sig.x}</span></div>`}
function tResumo(d){const inv=d.ST.filter(x=>x.score>=65).length,known=d.ST.filter(x=>x.score!=null).length;
 return `<div class="card"><div class="card-title">Em poucas palavras</div><p style="margin:0 0 12px;font-size:16.5px;">${esc(d.plain)}</p>${sigBox(d)}</div>
 <div class="kpis auto" style="margin-top:16px;">${kpi('Nota geral',d.global??'—',verdict(d.global).t)}${kpi('Próximos meses',d.short??'—',hzv(d.short).t+' · tendência, notícias, analistas')}${kpi('Próximos anos',d.long??'—',hzv(d.long).t+' · estratégias de longo prazo')}${kpi('Estratégias a favor',inv+' de '+known,'dizem "Investir"')}</div>
 <div class="grid grid-2"><div class="card"><div class="card-title">Perspetiva pelas notícias: ${d.out.lab}</div><p style="margin:0;">${d.out.txt.join(' ')}</p><p class="helptext">Confiança: ${d.out.conf}. É uma indicação de probabilidade, não uma previsão certa.</p></div>
 <div class="card"><div class="card-title">Próximos resultados</div>${d.cal?`<div style="font-family:var(--font-display);font-weight:700;font-size:26px;">${new Date(d.cal.date).toLocaleDateString('pt-PT',{day:'numeric',month:'long',year:'numeric'})}</div><p class="helptext">${d.cal.hour==='bmo'?'Antes da abertura da bolsa. ':d.cal.hour==='amc'?'Depois do fecho da bolsa. ':''}${d.cal.epsEstimate!=null?`Os analistas esperam um lucro de ${f(d.cal.epsEstimate,'$')} por ação. `:''}Nestes dias o preço costuma mexer muito; recebes um alerta 7 dias antes.</p>`:'<div class="helptext" style="margin:0;">Sem data anunciada nos próximos 4 meses.</div>'}</div></div>
 <div class="grid grid-2"><div class="card"><div class="card-title">Resumo por fator</div><div class="barlist">${d.F.map(x=>`<div class="brow"><div class="name">${x.nome.split(' (')[0]}</div><div class="track"><div class="fill" style="width:${x.score??0}%;background:${col(x.score)}"></div></div><div class="amt">${x.score??'—'}</div></div>`).join('')}</div>
 <p class="helptext">Escala 0–100 · ≥65 Investir · 45–64 Aguardar · &lt;45 Não investir.</p></div>
 <div class="card"><div class="card-title">O que dizem as estratégias</div>${d.ST.map((x,i)=>`<div class="sg-r"><span>${x.n.split(' (')[0]}<br><span class="micro">prazo: ${HZ[i]}</span></span><b>${badge(x.score)}</b></div>`).join('')}</div></div>
 <div class="card"><div class="card-title">Evolução da nota</div>${histChart(d.s)}</div>`}
function tFatores(d){return d.F.map(x=>`<div class="card"><div class="card-title">${x.nome} ${badge(x.score)}</div><p class="helptext" style="margin-top:-8px;">Fator ${x.tipo.toLowerCase()} · ${x.desc}</p>
 <table><thead><tr><th>Métrica</th><th>Valor</th><th>Nota</th><th>O que significa</th></tr></thead><tbody>${x.it.map(i=>`<tr><td data-label="Métrica">${i[0]}</td><td data-label="Valor" class="num"><b>${f(i[1],i[2])}</b></td><td data-label="Nota" style="min-width:110px;">${i[3]??'—'}${barH(i[3])}</td><td data-label="Significado" class="micro" style="font-size:13px;">${i[4]}</td></tr>`).join('')}</tbody></table>
 <p class="so-ref">Referência: ${ref(x.ref)}</p></div>`).join('')}
function tEstrat(d){return `<div class="card"><div class="card-title">Cada estratégia tem o seu prazo</div><p style="margin:0;">O Momentum serve para <b>meses</b> (3 a 12). Graham, Buffett, Lynch e Dividendos servem para <b>anos</b>. Se pensas manter a ação muitos anos, dá mais peso às de longo prazo; se pensas em meses, ao Momentum e às notícias.</p>
 <div class="so-tags" style="margin-top:12px;">${hzb('Próximos meses',d.short)}${hzb('Próximos anos',d.long)}</div></div>`+d.ST.map((x,i)=>`<div class="card"><div class="card-title">${x.n} ${badge(x.score)}</div><div class="so-tags" style="margin:-6px 0 10px;"><span class="so-badge so-n">Prazo: ${HZ[i]}</span></div><p style="margin:0 0 8px;"><b>O que é:</b> ${x.o}</p><p style="margin:0 0 12px;"><b>Resultados históricos:</b> ${x.res}</p>
 ${x.c.map(c=>`<div class="sg-r"><span><span class="${c.ok==null?'so-na':c.ok?'so-ok':'so-no'}">${c.ok==null?'○':c.ok?'✔':'✘'}</span>&nbsp; ${c.t}</span><b>${c.v||''}${c.ok==null?' <span class="micro">sem dados</span>':''}</b></div>`).join('')}
 <p class="so-ref">Referências: ${x.refs.map(ref).join(' · ')}</p></div>`).join('')}
function newsList(a){return a.length?a.slice(0,20).map(x=>`<div class="lr so-nr ${x.sent>15?'inc':x.sent<-15?'exp':'neu'}"><div class="lr-dot">${x.sent>15?'+':x.sent<-15?'−':'·'}</div><div class="lr-main"><div class="lr-t" style="white-space:normal;"><a href="${esc(x.url)}" target="_blank">${esc(x.headline)}</a></div><div class="lr-s">${esc(x.source)}${x.peer?' · '+esc(x.peer):''} · ${new Date(x.datetime*1000).toLocaleString('pt-PT',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</div></div></div>`).join(''):'<div class="empty">Sem notícias recentes.</div>'}
function tNoticias(d){const tone=s=>s>15?'positivo':s<-15?'negativo':'misto';
 return `<div class="card"><div class="card-title">O que pode vir a acontecer: ${d.out.lab}</div><p style="margin:0;">${d.out.txt.join(' ')}</p><p class="helptext">Confiança: ${d.out.conf}. Notícias atualizadas às ${new Date(d.newsTs).toLocaleTimeString('pt-PT',{hour:'2-digit',minute:'2-digit'})} (atualiza a cada 10 min).</p>
 <p class="so-ref">Método: contagem de palavras positivas e negativas nos títulos e resumos, com base no dicionário financeiro de ${ref({t:'Loughran & McDonald (2011), Journal of Finance',doi:'10.1111/j.1540-6261.2010.01625.x'})}. Notícias recentes pesam mais. Combinado com analistas, tendência do preço e surpresas nos resultados.</p></div>
 <div class="card"><div class="card-title">Temas em destaque e o que costuma acontecer</div>${d.nc.themes.length?d.nc.themes.map(t=>`<div class="goal-h">${t.k} <span class="micro" style="font-weight:500;">· ${t.n} notícias, tom ${tone(t.s)}</span></div><p style="margin:0;">${t.txt}</p><p class="so-ref" style="margin-top:4px;">${ref(t.r)}</p>`).join(''):'<div class="empty">Sem temas detetados.</div>'}
 ${d.ns.themes.length?`<div class="goal-h">No setor</div><p style="margin:0;">${d.ns.themes.slice(0,4).map(t=>`${t.k} (${t.n}, tom ${tone(t.s)})`).join(' · ')}</p>`:''}</div>
 <div class="grid grid-2"><div class="card"><div class="card-title">Notícias da empresa</div>${newsList(d.newsC)}</div><div class="card"><div class="card-title">Notícias do setor</div>${newsList(d.newsS)}</div></div>
 <p class="helptext">As notícias vêm em inglês, das fontes originais.</p>`}
function tv(){const c=$('#tv');c.innerHTML='<div class="tradingview-widget-container" style="height:100%"><div class="tradingview-widget-container__widget" style="height:100%"></div></div>';
 const s=document.createElement('script');s.src='https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';s.async=true;
 s.innerHTML=JSON.stringify({autosize:true,symbol:CUR,interval:'D',range:'12M',timezone:'Europe/Lisbon',theme:'light',style:'1',locale:'br',allow_symbol_change:true,compare_symbols:[{symbol:'AMEX:SPY',position:'SameScale'}],support_host:'https://www.tradingview.com'});
 c.firstChild.appendChild(s)}

/* ================= comparar ================= */
function renderComparar(){
 const opts=allSyms();
 document.querySelectorAll('.cmp-sel').forEach(el=>{const v=el.value;el.innerHTML='<option value="">— escolhe —</option>'+opts.map(s=>`<option value="${esc(s)}">${esc(s)}${DB.sum[s]?.name?' · '+esc(DB.sum[s].name):''}</option>`).join('');el.value=opts.includes(v)?v:''});
 if(!opts.length)$('#cmp-out').innerHTML='<div class="card"><div class="empty">Adiciona empresas no Painel ou na Carteira para as comparares.</div></div>';
}
$('#cmp-go').addEventListener('click',async()=>{
 const syms=[...new Set([...document.querySelectorAll('.cmp-sel')].map(x=>x.value).filter(Boolean))];
 if(syms.length<2){toast('Escolhe pelo menos 2 empresas');return}
 $('#cmp-out').innerHTML='<div class="card"><div class="empty">A analisar…</div></div>';
 for(const s of syms)await ensure(s);
 const D=syms.map(s=>CACHE[s]).filter(d=>d?.out);if(D.length<2){$('#cmp-out').innerHTML='<div class="card"><div class="empty">Não foi possível obter dados suficientes.</div></div>';return}
 const R=[['Nota geral',d=>d.global,1,v=>badge(v)],['Próximos meses',d=>d.short,1,v=>v??'—'],['Próximos anos',d=>d.long,1,v=>v??'—'],['Estratégias a favor',d=>d.ST.filter(x=>x.score>=65).length,1,v=>v+' de 8'],
  ...['val','rent','cresc','saude','mom','risco','anal','surp','news'].map(id=>[D[0].F.find(x=>x.id===id).nome.split(' (')[0],d=>d.F.find(x=>x.id===id).score,1,v=>v??'—']),
  ['P/E',d=>d.m.pe>0?d.m.pe:null,-1,v=>f(v,'x')],['ROE',d=>d.m.roe,1,v=>f(v,'%')],['Margem líquida',d=>d.m.netM,1,v=>f(v,'%')],['Crescimento vendas (5 anos)',d=>d.m.revG5,1,v=>f(v,'%')],['Dívida/capital',d=>d.m.de,-1,v=>f(v,'x')],['Beta (risco)',d=>d.m.beta,-1,v=>f(v)],['Dividendo',d=>d.m.dy,1,v=>f(v,'%')],['Variação 12 meses',d=>d.m.r52,1,v=>f(v,'%')],
  ...D[0].ST.map((x,i)=>[x.n.split(' (')[0],d=>d.ST[i].score,1,v=>badge(v)])];
 const cols=`grid-template-columns:minmax(150px,1.3fr) repeat(${D.length},minmax(110px,1fr));`;
 $('#cmp-out').innerHTML=`<div class="card"><div class="card-title">Lado a lado</div><div class="so-cmp"><div class="so-cmp-r so-cmp-h" style="${cols}"><span></span>${D.map(d=>`<span><b>${esc(d.s)}</b><br><span class="micro">${esc(d.p.name||'')}</span></span>`).join('')}</div>
 ${R.map(([l,fn,dir,fmt])=>{const vals=D.map(fn),nums=vals.filter(v=>v!=null),best=nums.length>1?(dir>0?Math.max(...nums):Math.min(...nums)):null;return `<div class="so-cmp-r" style="${cols}"><span>${l}</span>${vals.map(v=>`<span class="${v!=null&&v===best?'so-best':''}">${fmt(v)}</span>`).join('')}</div>`}).join('')}
 </div><p class="helptext">A verde: o melhor valor em cada linha. Lembra-te: nenhuma linha decide sozinha.</p></div>
 <div class="card"><div class="card-title">Em poucas palavras</div>${D.map(d=>`<div class="goal-h">${esc(d.s)}</div><p style="margin:0 0 8px;">${esc(d.plain)}</p>${sigBox(d)}`).join('')}</div>`;
});

/* ================= glossário ================= */
const GL=[['P/E (Preço/Lucro)','Preço da ação ÷ lucro por ação. Diz quantos anos de lucro pagas.','p/price-earningsratio'],['P/B (Preço/Valor Contabilístico)','Preço ÷ património líquido por ação.','p/price-to-bookratio'],['P/S (Preço/Vendas)','Valor da empresa em bolsa ÷ vendas anuais.','p/price-to-salesratio'],['PEG','P/E ÷ crescimento dos lucros. Abaixo de 1 = barato face ao crescimento.','p/pegratio'],['Rendimento dos lucros','Lucro ÷ preço (o inverso do P/E). Comparável a uma taxa de juro.','e/earningsyield'],['ROE','Lucro ÷ capital dos acionistas.','r/returnonequity'],['ROA','Lucro ÷ total de ativos.','r/returnonassets'],['ROI','Lucro ÷ capital investido.','r/returnoninvestment'],['Margem bruta','(Vendas − custo direto) ÷ vendas.','g/grossmargin'],['Margem operacional','Lucro operacional ÷ vendas.','o/operatingmargin'],['Margem líquida','Lucro final ÷ vendas.','n/net_margin'],['EPS (Lucro por ação)','Lucro total ÷ número de ações.','e/eps'],['Dívida/Capital próprio','Dívida total ÷ capital dos acionistas.','d/debtequityratio'],['Liquidez corrente','Ativos de curto prazo ÷ dívidas de curto prazo.','c/currentratio'],['Beta','Quanto a ação oscila face ao mercado (1 = igual).','b/beta'],['Momentum','Tendência de ações que sobem continuarem a subir no curto prazo.','m/momentum_investing'],['Rendimento de dividendo','Dividendo anual ÷ preço da ação.','d/dividendyield'],['Taxa de distribuição (payout)','Parte do lucro paga em dividendos.','d/dividendpayoutratio'],['Surpresa de resultados','Diferença entre o lucro real e o previsto pelos analistas.','e/earningssurprise'],['S&P 500','Índice das 500 maiores empresas dos EUA; serve de referência para saber se estás a bater o mercado.','s/sp500'],['Efeito disposição','Tendência para vender cedo demais o que ganha e manter tempo demais o que perde.','d/disposition-effect'],['Diversificação','Espalhar o dinheiro por várias empresas e setores para reduzir o risco.','d/diversification'],['Valor de mercado','Preço × número de ações.','m/marketcapitalization']];
$('#g-list').innerHTML=GL.map(g=>`<div class="sg-r"><span style="color:var(--text);"><b>${g[0]}</b><br><span class="micro" style="font-size:13.5px;">${g[1]}</span></span><b><a class="micro" href="https://www.investopedia.com/terms/${g[2]}.asp" target="_blank">Investopedia</a></b></div>`).join('');

/* ================= configuração e arranque ================= */
$('#cfg-save').addEventListener('click',()=>{DB.key=$('#cfg-key').value.trim();save();toast(DB.key?'Chave guardada':'Chave removida');if(DB.key){boot();switchView('painel')}});
$('#cfg-clear').addEventListener('click',()=>{if(!window.confirm('Remover todas as empresas do Painel? (a carteira mantém-se)'))return;DB.wl=[];save();toast('Empresas removidas')});
$('#cfg-notify').addEventListener('change',async e=>{if(e.target.checked){if(!('Notification' in window)){toast('Este browser não suporta notificações');e.target.checked=false;return}const p=await Notification.requestPermission();if(p!=='granted'){toast('Notificações não autorizadas');e.target.checked=false;return}}DB.cfg.notify=e.target.checked;save()});
$('#btn-refresh').addEventListener('click',async()=>{toast('A atualizar…');await refreshQuotes();if(CUR){await ensure(CUR,true);if(VIEW==='empresa')renderEmpresa()}});
let timers=[];
function boot(){timers.forEach(clearInterval);
 (async()=>{await loadFX();await loadSPY();await refreshQuotes();for(const s of allSyms())await ensure(s);pfAlerts();renderView()})();
 timers=[setInterval(refreshQuotes,60e3),setInterval(()=>{allSyms().filter(s=>CACHE[s]).forEach(s=>loadNews(s))},10*60e3),setInterval(async()=>{await loadFX();await loadSPY();for(const s of allSyms())await analyseFull(s);pfAlerts();renderView()},60*60e3)]}
function start(){started=true;KEY=DB.key;$('#cfg-key').value=KEY;$('#cfg-notify').checked=!!DB.cfg.notify;resetForm();renderAll();
 if(!KEY){switchView('config');toast('Cola a tua chave Finnhub para começar')}else boot()}
if(window.firebaseBridge)startAuth();else{let w=0;const iv=setInterval(()=>{if(window.firebaseBridge||++w>40){clearInterval(iv);startAuth()}},100)}
