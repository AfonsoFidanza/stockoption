/* StockOption — app.js (script clássico, carregado no fim do <body>) */
/* ================= utilidades ================= */
const $=s=>document.querySelector(s);
const LS={get:(k,d)=>{try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}},set:(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};
let KEY=LS.get('fh_key',''), WL=LS.get('wl',[]), PF=LS.get('pf',[]), CUR=null, SUB='resumo', EDIT=null;
const CACHE={}, QUOTES={};
const lin=(v,bad,good)=>{if(v==null||isNaN(v))return null;const t=(v-bad)/(good-bad);return Math.round(Math.max(0,Math.min(1,t))*100)};
const avg=a=>{a=a.filter(x=>x!=null&&!isNaN(x));return a.length?Math.round(a.reduce((s,x)=>s+x,0)/a.length):null};
const pick=(m,ks)=>{for(const k of ks){const v=m?.[k];if(v!=null&&v!==''&&!isNaN(v))return +v}return null};
const f=(v,t)=>v==null||isNaN(v)?'—':t==='%'?v.toFixed(1).replace('.',',')+'%':t==='x'?v.toFixed(1).replace('.',',')+'x':t==='$'?v.toLocaleString('pt-PT',{minimumFractionDigits:2,maximumFractionDigits:2}):(+v).toFixed(2).replace('.',',');
const day=d=>new Date(Date.now()-d*864e5).toISOString().slice(0,10);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function verdict(s){if(s==null)return{t:'Sem dados',c:'so-n'};if(s>=65)return{t:'Investir',c:'so-g'};if(s>=45)return{t:'Aguardar',c:'so-a'};return{t:'Não investir',c:'so-r'}}
const badge=s=>{const v=verdict(s);return `<span class="so-badge ${v.c}">${v.t}${s!=null?' · '+s:''}</span>`};
const col=s=>s==null?'#8C94A0':s>=65?'var(--income)':s>=45?'var(--warn)':'var(--expense)';
const barH=s=>`<div class="gauge-track" style="height:8px;margin:6px 0 0;"><div class="gauge-fill" style="width:${s??0}%;background:${col(s)}"></div></div>`;
const ref=r=>r.doi?`${esc(r.t)} <a href="https://doi.org/${r.doi}" target="_blank">doi:${r.doi}</a>`:esc(r.t);
function status(t,ok){const el=$('#tb-sync');el.querySelector('span').textContent=t;el.classList.toggle('ok',!!ok)}
let tT;function toast(t){const el=$('#toast');el.textContent=t;el.classList.add('show');clearTimeout(tT);tT=setTimeout(()=>el.classList.remove('show'),2600)}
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
 analyse(d);LS.set('sum_'+s,{score:d.global,name:d.p.name||s,ts:d.ts});
 status('Análise de '+s+' atualizada às '+new Date().toLocaleTimeString('pt-PT'));
 return d;
}
async function loadNews(s,quiet){
 const d=CACHE[s];if(!d)return;
 const cn=await safe(api('company-news',{symbol:s,from:day(14),to:day(0)}))||[];
 let sec=[];for(const pr of d.peers){const n=await safe(api('company-news',{symbol:pr,from:day(7),to:day(0)}))||[];sec=sec.concat(n.slice(0,10).map(x=>({...x,peer:pr})))}
 const ded=a=>{const seen=new Set();return a.filter(x=>{const k=(x.headline||'').toLowerCase();if(!k||seen.has(k))return false;seen.add(k);return true}).sort((a,b)=>b.datetime-a.datetime)};
 d.newsC=ded(cn).slice(0,40).map(scoreNews);d.newsS=ded(sec).slice(0,40).map(scoreNews);d.newsTs=Date.now();
 if(!quiet){analyse(d);if(CUR===s)renderEmpresa();renderCarteira()}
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


/* ================= navegação (igual ao PerFin) ================= */
const MS_ICON={};
document.querySelectorAll('.navlist button[data-view]').forEach(b=>{MS_ICON[b.dataset.view]=b.querySelector('svg').outerHTML.replace(/width="20" height="20"/,'width="26" height="26"')});
function switchView(v){
 document.querySelectorAll('.navlist button[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===v));
 document.querySelectorAll('.view').forEach(s=>s.classList.toggle('active',s.dataset.v===v));
 closeMoreSheet();window.scrollTo(0,0);
 if(v==='painel')renderPainel();if(v==='carteira')renderCarteira();if(v==='empresa')renderEmpresa();
}
document.querySelectorAll('.navlist button[data-view]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
function openMoreSheet(){
 const g=$('#ms-grid'),cur=document.querySelector('.view.active').dataset.v;
 g.innerHTML=[...document.querySelectorAll('.navlist button[data-view]')].map(b=>`<button type="button" data-v="${b.dataset.view}" class="${b.dataset.view===cur?'on':''}"><i>${MS_ICON[b.dataset.view]}</i><span>${b.textContent.trim()}</span></button>`).join('');
 g.querySelectorAll('button').forEach(b=>b.onclick=()=>switchView(b.dataset.v));
 const sh=$('#more-sheet');sh.classList.add('show');sh.setAttribute('aria-hidden','false');
}
function closeMoreSheet(){const sh=$('#more-sheet');sh.classList.remove('show');sh.setAttribute('aria-hidden','true')}
$('#more-sheet .ms-scrim').addEventListener('click',closeMoreSheet);
$('#bottom-nav button').addEventListener('click',openMoreSheet);

/* ================= cotações ================= */
const allSyms=()=>[...new Set([...WL,...PF.map(p=>p.s)])];
async function refreshQuotes(){
 if(!KEY)return;
 for(const s of allSyms()){const q=await safe(api('quote',{symbol:s}));if(q&&q.c){QUOTES[s]=q;if(CACHE[s])CACHE[s].q=q}}
 renderPainel();renderCarteira();if(CUR&&CACHE[CUR])renderHead();
 status('atualizado '+new Date().toLocaleTimeString('pt-PT',{hour:'2-digit',minute:'2-digit'}),true);
}
async function ensure(s,force){if(force||!CACHE[s]||Date.now()-CACHE[s].ts>3600e3)await loadAll(s);return CACHE[s]}

/* ================= painel ================= */
const kpi=(l,v,s)=>`<div class="kpi"><div class="k-lbl">${l}</div><div class="k-val">${v}</div><div class="k-sub">${s}</div></div>`;
function renderPainel(){
 const sums=WL.map(s=>LS.get('sum_'+s,null));
 $('#p-kpis').innerHTML=kpi('Empresas seguidas',WL.length,'escolhidas por ti')+kpi('Para investir',sums.filter(x=>x&&x.score>=65).length,'nota ≥ 65')+kpi('Para evitar',sums.filter(x=>x&&x.score<45).length,'nota abaixo de 45');
 $('#p-list').innerHTML=WL.length?WL.map(s=>{const q=QUOTES[s],sm=LS.get('sum_'+s,null),cls=!q?'neu':q.dp>=0?'inc':'exp';
  return `<div class="lr so-lr ${cls}" onclick="openCo(${tick(s)})"><div class="lr-dot">${esc(s[0])}</div><div class="lr-main"><div class="lr-t">${esc(s)} <span class="lr-note">· ${esc(sm?.name||'')}</span></div><div class="lr-s">${sm?badge(sm.score):'<span class="so-badge so-n">a analisar…</span>'}</div></div>
  <div class="lr-amt"><b>${q?f(q.c,'$'):'…'}</b><small>${q?(q.dp>=0?'+':'')+f(q.dp,'%')+' hoje':''}</small></div><div class="lr-act"><button class="icon-btn" title="Remover" onclick="event.stopPropagation();rmT(${tick(s)})">✕</button></div></div>`}).join(''):'<div class="empty">Ainda não adicionaste empresas. Procura uma em cima.</div>';
}
let sT;$('#q').addEventListener('input',()=>{clearTimeout(sT);sT=setTimeout(search,400)});
async function search(){
 const q=$('#q').value.trim();if(!q){$('#sres').innerHTML='';return}
 if(!KEY){$('#sres').innerHTML='<div class="helptext">Primeiro guarda a tua chave em Configuração &amp; Guia.</div>';return}
 const r=await safe(api('search',{q}));
 $('#sres').innerHTML=(r?.result||[]).slice(0,8).map(x=>`<button type="button" class="so-sr" onclick="addT(${tick(x.symbol)})"><b>${esc(x.symbol)}</b> · ${esc(x.description)}</button>`).join('')||'<div class="helptext">Sem resultados.</div>';
}
function addT(s){if(!WL.includes(s)){WL.push(s);LS.set('wl',WL)}$('#q').value='';$('#sres').innerHTML='';renderPainel();openCo(s)}
function rmT(s){WL=WL.filter(x=>x!==s);LS.set('wl',WL);renderPainel()}

/* ================= carteira ================= */
function posAdvice(p,d){
 if(d&&!d.out)d=null;
 const q=QUOTES[p.s]||d?.q||{},px=q.c,val=px!=null?px*p.qty:null,cost=p.price*p.qty,gain=val!=null?val-cost:null,gp=val!=null&&cost?gain/cost*100:null;
 if(!d)return{px,val,cost,gain,gp,t:'A analisar…',c:'so-n',why:[]};
 const s=d.global,o=d.out.s??0,why=[];let t,c;
 if(s==null)return{px,val,cost,gain,gp,t:'Sem dados suficientes',c:'so-n',why:['A Finnhub não devolveu indicadores para esta empresa (no plano grátis isto acontece sobretudo fora dos EUA).']};
 if(s>=65&&o>=-20){t='Manter · pode reforçar';c='so-g';why.push(`A empresa tem boa nota (${s}) e as notícias não são negativas.`)}
 else if(s>=45&&o>=-20){t='Manter e acompanhar';c='so-a';why.push(`Nota intermédia (${s}): sem sinais fortes para comprar mais nem para vender.`)}
 else if(s>=45){t='Manter com cautela';c='so-a';why.push(`Nota razoável (${s}), mas as notícias e a tendência recentes são negativas (${o}). Vale a pena acompanhar de perto.`)}
 else if(o>20){t='Rever — sinais mistos';c='so-a';why.push(`Os indicadores são fracos (${s}), mas as notícias estão positivas (${o}). Confirma se a melhoria é real antes de decidir.`)}
 else{t='Considerar vender';c='so-r';why.push(`Indicadores fracos (${s}) e sem notícias positivas a compensar (${o}).`)}
 if(gp!=null&&gp>=30&&s<45)why.push(`Tens um ganho de ${f(gp,'%')}: podes vender parte e ficar com esse ganho garantido.`);
 if(gp!=null&&gp<0&&c==='so-r')why.push('Está em perda, mas o preço a que compraste não deve pesar na decisão. Estudos mostram que os investidores tendem a manter tempo demais as ações que perdem e a vender cedo demais as que ganham (o chamado "efeito disposição").');
 if(gp!=null&&gp>0&&c==='so-g')why.push('Está a ganhar e os fundamentos continuam bons: vender só por estar a ganhar é um erro comum (efeito disposição).');
 const th=d.nc?.themes?.[0];if(th)why.push(`Tema mais falado nas notícias: <b>${th.k}</b> (${th.n} notícias, tom ${th.s>15?'positivo':th.s<-15?'negativo':'misto'}).`);
 return{px,val,cost,gain,gp,t,c,why};
}
function renderCarteira(){
 if(!$('#c-list'))return;
 const rows=PF.map(p=>({p,a:posAdvice(p,CACHE[p.s])}));
 const tv=rows.reduce((s,r)=>s+(r.a.val??r.a.cost),0),tc=rows.reduce((s,r)=>s+r.a.cost,0),tg=tv-tc;
 $('#c-kpis').innerHTML=kpi('Valor atual',f(tv,'$'),`${PF.length} posições`)+kpi('Investido',f(tc,'$'),'preço de compra × quantidade')+kpi('Ganho / perda',`<span class="${tg>=0?'pos':'neg'}">${tg>=0?'+':''}${f(tg,'$')}</span>`,tc?(tg>=0?'+':'')+f(tg/tc*100,'%'):'—');
 if(!PF.length){$('#c-list').innerHTML='<div class="card"><div class="empty">Ainda não registaste nenhuma compra.</div></div>';return}
 $('#c-list').innerHTML=rows.map(({p,a})=>{const d=CACHE[p.s]?.out?CACHE[p.s]:null,w=tv?(a.val??a.cost)/tv*100:0;
  const conc=PF.length>1&&w>25?`<div class="warn-item" style="margin-top:10px;"><span class="dot">●</span><span>Esta posição pesa <b>${f(w,'%')}</b> da carteira. Ter muito dinheiro numa só empresa aumenta o risco; diversificar reduz o risco sem reduzir necessariamente o retorno esperado.</span></div>`:'';
  return `<div class="card"><div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start;">
   <div><div class="card-title" style="margin:0 0 4px;">${esc(p.s)} <span class="lr-note" style="font-weight:500;font-size:15px;">${esc(d?.p?.name||'')}</span></div><span class="so-badge ${a.c}">${a.t}</span></div>
   <div class="row-actions"><button class="btn small secondary" onclick="openCo(${tick(p.s)})">Ver análise</button><button class="icon-btn" title="Editar" onclick="editP('${p.id}')">✎</button><button class="icon-btn" title="Remover" onclick="rmP('${p.id}')">✕</button></div></div>
   <div class="iv-kv" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr));">
    <div><span>Quantidade</span><b>${f(p.qty)}</b></div><div><span>Preço de compra</span><b>${f(p.price,'$')}</b></div><div><span>Preço atual</span><b>${f(a.px,'$')}</b></div>
    <div><span>Valor atual</span><b>${f(a.val,'$')}</b></div><div><span>Ganho / perda</span><b class="${(a.gain??0)>=0?'pos':'neg'}">${a.gain!=null?(a.gain>=0?'+':'')+f(a.gain,'$')+' ('+f(a.gp,'%')+')':'—'}</b></div><div><span>Peso na carteira</span><b>${f(w,'%')}</b></div></div>
   ${d?`<div class="sg-r" style="margin-top:12px;"><span>Nota da empresa hoje</span><b>${badge(d.global)}</b></div><div class="sg-r"><span>Perspetiva pelas notícias</span><b>${d.out.lab}</b></div>`:''}
   ${a.why.length?`<ul class="wl-list" style="margin-top:12px;">${a.why.map(x=>`<li>${x}</li>`).join('')}</ul>`:''}${conc}
   <p class="so-ref">Comprado em ${p.date?new Date(p.date).toLocaleDateString('pt-PT'):'—'}. Referências: ${ref({t:'Shefrin & Statman (1985), Journal of Finance (efeito disposição);',doi:'10.1111/j.1540-6261.1985.tb05002.x'})} ${ref({t:'Odean (1998), Journal of Finance;',doi:'10.1111/0022-1082.00072'})} ${ref({t:'Markowitz (1952), Journal of Finance (diversificação).',doi:'10.1111/j.1540-6261.1952.tb01525.x'})}</p></div>`}).join('');
}
function resetForm(){EDIT=null;['c-sym','c-qty','c-price'].forEach(i=>$('#'+i).value='');$('#c-date').value=new Date().toISOString().slice(0,10);$('#c-add').textContent='Adicionar à carteira';$('#c-cancel').style.display='none';$('#c-form-t').textContent='Registar ação comprada'}
$('#c-add').addEventListener('click',async()=>{
 const s=$('#c-sym').value.trim().toUpperCase(),qty=+$('#c-qty').value,price=+$('#c-price').value,date=$('#c-date').value;
 if(!KEY){toast('Primeiro guarda a tua chave em Configuração & Guia');return}
 if(!s||!(qty>0)||!(price>0)){toast('Preenche símbolo, quantidade e preço');return}
 if(EDIT){const p=PF.find(x=>x.id===EDIT);Object.assign(p,{s,qty,price,date})}else PF.push({id:Date.now().toString(36),s,qty,price,date});
 LS.set('pf',PF);resetForm();renderCarteira();toast('Guardado');
 const q=await safe(api('quote',{symbol:s}));if(q?.c)QUOTES[s]=q;else toast('Não encontrei cotação para '+s+' — confirma o símbolo');
 await ensure(s);renderCarteira();
});
$('#c-cancel').addEventListener('click',resetForm);
function editP(id){const p=PF.find(x=>x.id===id);EDIT=id;$('#c-sym').value=p.s;$('#c-qty').value=p.qty;$('#c-price').value=p.price;$('#c-date').value=p.date||'';$('#c-add').textContent='Guardar alterações';$('#c-cancel').style.display='';$('#c-form-t').textContent='Editar compra';window.scrollTo({top:0,behavior:'smooth'})}
function rmP(id){if(!confirmRm())return;PF=PF.filter(x=>x.id!==id);LS.set('pf',PF);renderCarteira()}
const confirmRm=()=>window.confirm('Remover esta compra da carteira?');

/* ================= empresa ================= */
async function openCo(s){CUR=s;switchView('empresa');if(!CACHE[s]||Date.now()-CACHE[s].ts>3600e3){$('#e-empty').style.display='none';$('#e-body').style.display='block';$('#e-head').innerHTML='<div class="card"><div class="empty">A analisar '+esc(s)+'… (pode demorar uns segundos)</div></div>';$('#e-tabs').innerHTML='';$('#e-content').innerHTML='';await ensure(s)}if(CUR===s)renderEmpresa();renderPainel()}
const TABS=[['resumo','Resumo'],['fatores','Fatores'],['estrat','Estratégias'],['noticias','Notícias e cenários'],['grafico','Gráfico']];
function renderEmpresa(){
 const d=CACHE[CUR]?.out?CACHE[CUR]:null;$('#e-empty').style.display=d?'none':'block';$('#e-body').style.display=d?'block':'none';if(!d)return;
 renderHead();
 $('#e-tabs').innerHTML=TABS.map(([k,n])=>`<button class="${SUB===k?'active':''}" onclick="SUB='${k}';renderEmpresa()">${n}</button>`).join('');
 $('#e-content').innerHTML=({resumo:tResumo,fatores:tFatores,estrat:tEstrat,noticias:tNoticias,grafico:()=>'<div class="card"><div id="tv"></div><p class="so-ref">Gráfico em tempo real fornecido pela TradingView.</p></div>'})[SUB](d);
 if(SUB==='grafico')tv();
}
function renderHead(){const d=CACHE[CUR];if(!d||!$('#e-head'))return;const q=QUOTES[CUR]||d.q||{};
 $('#e-head').innerHTML=`<div class="hero"><div style="display:flex;gap:14px;align-items:center;min-width:0;">${d.p.logo?`<img class="so-logo" src="${esc(d.p.logo)}" alt="">`:''}<div style="min-width:0;"><div class="hero-label">${esc(d.p.finnhubIndustry||'')} · ${esc(CUR)}</div><div class="card-title" style="margin:0;font-size:24px;">${esc(d.p.name||CUR)}</div></div></div>
 <div><div class="hero-label">Preço (${esc(d.p.currency||'')})</div><div class="hero-value">${f(q.c,'$')}</div><div class="${q.dp>=0?'pos':'neg'}" style="font-weight:600;">${q.dp>=0?'+':''}${f(q.d,'$')} (${f(q.dp,'%')}) hoje</div></div>
 <div><div class="hero-label">Classificação geral</div><div style="font-size:18px;">${badge(d.global)}</div></div></div>`}
function tResumo(d){const inv=d.ST.filter(x=>x.score>=65).length,known=d.ST.filter(x=>x.score!=null).length;
 return `<div class="kpis">${kpi('Fatores principais (70%)',d.P??'—',verdict(d.P).t)}${kpi('Fatores secundários (30%)',d.S??'—',verdict(d.S).t)}${kpi('Estratégias a favor',inv+' de '+known,'dizem "Investir"')}</div>
 <div class="card"><div class="card-title">Perspetiva pelas notícias: ${d.out.lab}</div><p style="margin:0;">${d.out.txt.join(' ')}</p><p class="helptext">Confiança: ${d.out.conf}. É uma indicação de probabilidade, não uma previsão certa.</p></div>
 <div class="grid grid-2"><div class="card"><div class="card-title">Resumo por fator</div><div class="barlist">${d.F.map(x=>`<div class="brow"><div class="name">${x.nome.split(' (')[0]}</div><div class="track"><div class="fill" style="width:${x.score??0}%;background:${col(x.score)}"></div></div><div class="amt">${x.score??'—'}</div></div>`).join('')}</div>
 <p class="helptext">Escala 0–100 · ≥65 Investir · 45–64 Aguardar · &lt;45 Não investir.</p></div>
 <div class="card"><div class="card-title">O que dizem as estratégias</div>${d.ST.map(x=>`<div class="sg-r"><span>${x.n}</span><b>${badge(x.score)}</b></div>`).join('')}</div></div>`}
function tFatores(d){return d.F.map(x=>`<div class="card"><div class="card-title">${x.nome} ${badge(x.score)}</div><p class="helptext" style="margin-top:-8px;">Fator ${x.tipo.toLowerCase()} · ${x.desc}</p>
 <table><thead><tr><th>Métrica</th><th>Valor</th><th>Nota</th><th>O que significa</th></tr></thead><tbody>${x.it.map(i=>`<tr><td data-label="Métrica">${i[0]}</td><td data-label="Valor" class="num"><b>${f(i[1],i[2])}</b></td><td data-label="Nota" style="min-width:110px;">${i[3]??'—'}${barH(i[3])}</td><td data-label="Significado" class="micro" style="font-size:13px;">${i[4]}</td></tr>`).join('')}</tbody></table>
 <p class="so-ref">Referência: ${ref(x.ref)}</p></div>`).join('')}
function tEstrat(d){return d.ST.map(x=>`<div class="card"><div class="card-title">${x.n} ${badge(x.score)}</div><p style="margin:0 0 8px;"><b>O que é:</b> ${x.o}</p><p style="margin:0 0 12px;"><b>Resultados históricos:</b> ${x.res}</p>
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
 s.innerHTML=JSON.stringify({autosize:true,symbol:CUR,interval:'D',range:'12M',timezone:'Europe/Lisbon',theme:'light',style:'1',locale:'br',allow_symbol_change:true,support_host:'https://www.tradingview.com'});
 c.firstChild.appendChild(s)}

/* ================= glossário ================= */
const GL=[['P/E (Preço/Lucro)','Preço da ação ÷ lucro por ação. Diz quantos anos de lucro pagas.','p/price-earningsratio'],['P/B (Preço/Valor Contabilístico)','Preço ÷ património líquido por ação.','p/price-to-bookratio'],['P/S (Preço/Vendas)','Valor da empresa em bolsa ÷ vendas anuais.','p/price-to-salesratio'],['PEG','P/E ÷ crescimento dos lucros. Abaixo de 1 = barato face ao crescimento.','p/pegratio'],['Rendimento dos lucros','Lucro ÷ preço (o inverso do P/E). Comparável a uma taxa de juro.','e/earningsyield'],['ROE','Lucro ÷ capital dos acionistas.','r/returnonequity'],['ROA','Lucro ÷ total de ativos.','r/returnonassets'],['ROI','Lucro ÷ capital investido.','r/returnoninvestment'],['Margem bruta','(Vendas − custo direto) ÷ vendas.','g/grossmargin'],['Margem operacional','Lucro operacional ÷ vendas.','o/operatingmargin'],['Margem líquida','Lucro final ÷ vendas.','n/net_margin'],['EPS (Lucro por ação)','Lucro total ÷ número de ações.','e/eps'],['Dívida/Capital próprio','Dívida total ÷ capital dos acionistas.','d/debtequityratio'],['Liquidez corrente','Ativos de curto prazo ÷ dívidas de curto prazo.','c/currentratio'],['Beta','Quanto a ação oscila face ao mercado (1 = igual).','b/beta'],['Momentum','Tendência de ações que sobem continuarem a subir no curto prazo.','m/momentum_investing'],['Rendimento de dividendo','Dividendo anual ÷ preço da ação.','d/dividendyield'],['Taxa de distribuição (payout)','Parte do lucro paga em dividendos.','d/dividendpayoutratio'],['Surpresa de resultados','Diferença entre o lucro real e o previsto pelos analistas.','e/earningssurprise'],['Efeito disposição','Tendência para vender cedo demais o que ganha e manter tempo demais o que perde.','d/disposition-effect'],['Diversificação','Espalhar o dinheiro por várias empresas e setores para reduzir o risco.','d/diversification'],['Valor de mercado','Preço × número de ações.','m/marketcapitalization']];
$('#g-list').innerHTML=GL.map(g=>`<div class="sg-r"><span style="color:var(--text);"><b>${g[0]}</b><br><span class="micro" style="font-size:13.5px;">${g[1]}</span></span><b><a class="micro" href="https://www.investopedia.com/terms/${g[2]}.asp" target="_blank">Investopedia</a></b></div>`).join('');

/* ================= configuração e arranque ================= */
$('#cfg-key').value=KEY;
$('#cfg-save').addEventListener('click',()=>{KEY=$('#cfg-key').value.trim();LS.set('fh_key',KEY);toast(KEY?'Chave guardada':'Chave removida');if(KEY){boot();switchView('painel')}});
$('#cfg-clear').addEventListener('click',()=>{if(!window.confirm('Remover todas as empresas do Painel? (a carteira mantém-se)'))return;WL=[];LS.set('wl',WL);renderPainel();toast('Empresas removidas')});
$('#btn-refresh').addEventListener('click',async()=>{await refreshQuotes();if(CUR){await ensure(CUR,true);renderEmpresa()}});
let timers=[];
function boot(){timers.forEach(clearInterval);refreshQuotes();
 (async()=>{for(const s of PF.map(p=>p.s))await ensure(s);renderCarteira()})();
 timers=[setInterval(refreshQuotes,60e3),setInterval(()=>{if(CUR)loadNews(CUR);PF.forEach(p=>{if(p.s!==CUR)loadNews(p.s)})},10*60e3),setInterval(async()=>{for(const s of allSyms().filter(s=>CACHE[s]))await loadAll(s);renderEmpresa();renderCarteira()},60*60e3)]}
resetForm();renderPainel();renderCarteira();
if(!KEY){status('sem chave');switchView('config');toast('Cola a tua chave Finnhub para começar')}else boot();
