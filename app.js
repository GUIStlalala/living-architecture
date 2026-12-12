import {getDocument,GlobalWorkerOptions} from './vendor/pdf.mjs';
const pdfAsset = name => new URL(`./vendor/${name}`, import.meta.url).href;
GlobalWorkerOptions.workerSrc=pdfAsset('pdf.worker.mjs');
const $=id=>document.getElementById(id),sheets=[],actors=[];
let pdf,zoom=1,globalOriginal=false,queue=Promise.resolve();
function notice(text){$('message').textContent=text;$('message').hidden=false;}
// Colour correction belongs only to the opted-in video. Never filter its PDF parent.
function applyVideoColor(video,id,correction){
  if(!correction?.enabled)return;
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  svg.setAttribute('width','0');svg.setAttribute('height','0');svg.setAttribute('aria-hidden','true');svg.style.position='absolute';
  const defs=document.createElementNS(ns,'defs'),filter=document.createElementNS(ns,'filter');filter.id=`video-color-${id}`;
  for(const [key,value]of Object.entries({x:'0',y:'0',width:'1',height:'1','color-interpolation-filters':'sRGB'}))filter.setAttribute(key,value);
  const transfer=document.createElementNS(ns,'feComponentTransfer');
  for(const channel of ['R','G','B']){const fn=document.createElementNS(ns,`feFunc${channel}`);fn.setAttribute('type','table');fn.setAttribute('tableValues',correction.curves[channel].join(' '));transfer.append(fn);}
  filter.append(transfer);defs.append(filter);svg.append(defs);document.body.append(svg);video.style.filter=`url("#${filter.id}")`;
}
function update(actor){const original=globalOriginal||actor.original;actor.el.classList.toggle('original',original);actor.compare.textContent=original?'返回动态':'原图';actor.state.textContent=original?'静态原图':actor.failed?'视频不可用':actor.blocked?'点击播放':'';actor.el.classList.toggle('blocked',!!actor.blocked||!!actor.failed);
  const should=(actor.visible||document.fullscreenElement===actor.el)&&!document.hidden&&!actor.paused&&!original&&!actor.failed;
  if(should&&!actor.video.hasAttribute('src'))actor.video.src=actor.src;
  if(should){const attempt=++actor.attempt;actor.video.play().then(()=>{if(attempt!==actor.attempt)return;actor.blocked=false;actor.el.classList.remove('blocked');}).catch(e=>{if(e.name==='AbortError'||attempt!==actor.attempt)return;actor.blocked=true;actor.state.textContent='点击播放';actor.play.textContent='播放';actor.el.classList.add('blocked');});}else{actor.attempt++;actor.video.pause();}
  actor.play.textContent=actor.paused||actor.blocked?'播放':'暂停';
}
function mount(config,sheet){const r=config.pdfRect;config={...config,rect:{x:r.x/sheet.width,y:r.y/sheet.height,width:r.width/sheet.width,height:r.height/sheet.height}};
  const el=document.createElement('section');el.className='motion';el.id=config.id;el.setAttribute('aria-label',`${config.title}动态画面`);for(const [k,v]of Object.entries({left:config.rect.x,top:config.rect.y,width:config.rect.width,height:config.rect.height}))el.style[k]=`${v*100}%`;
  const video=document.createElement('video');video.muted=config.muted;video.defaultMuted=config.muted;video.loop=config.loop;video.playsInline=true;video.preload='none';video.style.objectFit=config.fit;video.style.objectPosition=config.objectPosition;video.setAttribute('aria-label',config.title);el.append(video);
  if(config.sourceInset)video.style.setProperty('--source-view-box',`inset(${config.sourceInset.map(value=>value+'%').join(' ')})`);
  applyVideoColor(video,config.id,config.colorCorrection);
  const preview=document.createElement('img');preview.className='original-preview';preview.alt=`${config.title}原图`;el.append(preview);
  const state=document.createElement('span');state.className='video-state';el.append(state);
  const toolbar=document.createElement('div');toolbar.className='video-tools';const buttons=['暂停','原图','全屏 ↗'].map(text=>{const b=document.createElement('button');b.textContent=text;toolbar.append(b);return b;});el.append(toolbar);sheet.el.append(el);
  const actor={...config,el,video,state,preview,play:buttons[0],compare:buttons[1],paused:!config.autoplay,original:false,visible:false,attempt:0};actors.push(actor);
  actor.captions=(config.pdfCaptions||[]).map(([x,y,width,height])=>{
    const patch=document.createElement('canvas');
    patch.className='pdf-caption';
    patch.setAttribute('aria-hidden','true');
    const local={left:(x-r.x)/r.width,top:(y-r.y)/r.height,width:width/r.width,height:height/r.height};
    for(const [key,value] of Object.entries(local))patch.style[key]=`${value*100}%`;
    el.insertBefore(patch,preview);
    return {patch,coords:[x/sheet.width,y/sheet.height,width/sheet.width,height/sheet.height]};
  });
  (sheet.motionActors??=[]).push(actor);
  buttons[0].onclick=()=>{actor.paused=actor.blocked?false:!actor.paused;actor.blocked=false;update(actor);};buttons[1].onclick=()=>{if(globalOriginal){globalOriginal=false;actor.original=false;$('compare').textContent='查看原图';$('compare').setAttribute('aria-pressed','false');}else actor.original=!actor.original;actors.forEach(update);};
  buttons[2].onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else{await render(sheet);const c=sheet.canvas,r=config.rect;const crop=document.createElement('canvas');crop.width=Math.round(c.width*r.width);crop.height=Math.round(c.height*r.height);crop.getContext('2d').drawImage(c,c.width*r.x,c.height*r.y,c.width*r.width,c.height*r.height,0,0,crop.width,crop.height);preview.src=crop.toDataURL();await el.requestFullscreen();}}catch{notice('当前浏览器未能进入全屏，请使用浏览器全屏查看。');}};
  video.addEventListener('playing',()=>el.classList.add('has-frame'));
  video.addEventListener('error',()=>{el.classList.remove('has-frame');actor.failed=true;actor.original=true;update(actor);});
  const observer=new IntersectionObserver(entries=>{actor.visible=entries[0].intersectionRatio>=config.visibilityThreshold;update(actor);},{threshold:[0,config.visibilityThreshold]});observer.observe(el);update(actor);
}
function renderPlan(sheet){const cssWidth=sheet.el.getBoundingClientRect().width,cssHeight=cssWidth*sheet.height/sheet.width;
  const ratio=Math.min(Math.max(2,devicePixelRatio||1),16384/Math.max(cssWidth,cssHeight),Math.sqrt(24*1024*1024/(cssWidth*cssHeight)));
  return {target:Math.ceil(cssWidth*ratio),ratio};}
function drawCaptions(sheet){
  for(const actor of sheet.motionActors||[]){
    for(const {patch,coords:[x,y,w,h]} of actor.captions){
      const {canvas}=sheet;
      patch.width=Math.ceil(w*canvas.width);
      patch.height=Math.ceil(h*canvas.height);
      patch.getContext('2d').drawImage(canvas,x*canvas.width,y*canvas.height,w*canvas.width,h*canvas.height,0,0,patch.width,patch.height);
    }
  }
}
function releaseFar(){for(const s of sheets){if(s.task||s.near||s.canvas.width<=1||(s.motionActors||[]).some(a=>a.el===document.fullscreenElement))continue;const r=s.el.getBoundingClientRect();if(r.bottom< -innerHeight||r.top>innerHeight*2){s.canvas.width=s.canvas.height=1;s.renderedWidth=0;s.el.classList.remove('rendered');}}}
async function render(sheet){if(sheet.task)await sheet.task;const {target,ratio}=renderPlan(sheet);if(sheet.renderedWidth===target)return;
  sheet.task=(async()=>{const started=performance.now(),page=await pdf.getPage(sheet.number),viewport=page.getViewport({scale:target/page.getViewport({scale:1}).width});const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
  sheet.canvas.replaceWith(canvas);sheet.canvas=canvas;drawCaptions(sheet);sheet.renderedWidth=target;sheet.el.dataset.renderRatio=ratio;sheet.el.dataset.renderMs=Math.round(performance.now()-started);sheet.el.classList.add('rendered');})();try{await sheet.task;}finally{sheet.task=null;}releaseFar();if(sheet.near&&sheet.renderedWidth!==renderPlan(sheet).target)enqueue(sheet);}
function enqueue(sheet){if(sheet.queued)return;sheet.queued=true;queue=queue.then(async()=>{sheet.queued=false;if(sheet.near)await render(sheet);}).catch(e=>{console.error(e);notice(`PDF 第 ${sheet.number} 页渲染失败，请刷新或查看原始 PDF。`);});}
function resize(){for(const s of sheets)if(s.near)enqueue(s);}
try{
  const [dimensions,configs]=await Promise.all([fetch('pages.json').then(r=>r.json()),fetch('videos.json').then(r=>r.json())]);
  const maxWidth=Math.max(...dimensions.map(p=>p.width));
  const observer=new IntersectionObserver(entries=>{for(const entry of entries){const sheet=sheets.find(s=>s.el===entry.target);sheet.near=entry.isIntersecting;if(sheet.near)enqueue(sheet);}releaseFar();},{rootMargin:'500px 0px'});
  pdf=await getDocument({url:'assets/portfolio.pdf',cMapUrl:pdfAsset('cmaps/'),cMapPacked:true,standardFontDataUrl:pdfAsset('standard_fonts/'),wasmUrl:pdfAsset('wasm/'),disableStream:true,disableAutoFetch:true,rangeChunkSize:262144}).promise;
  if(pdf.numPages!==dimensions.length)throw Error('PDF 页数与页面配置不一致，请重新生成 pages.json');
  for(const dim of dimensions){const el=document.createElement('article');el.className='sheet';el.id=`page-${dim.page}`;el.style.width=`${dim.width/maxWidth*100}%`;el.style.aspectRatio=`${dim.width}/${dim.height}`;el.setAttribute('aria-label',`PDF 第 ${dim.page} 页`);const canvas=document.createElement('canvas');canvas.width=canvas.height=1;el.append(canvas);const placeholder=document.createElement('div');placeholder.className='placeholder';placeholder.textContent=`PDF · ${dim.page} / ${dimensions.length}`;el.append(placeholder);$('pages').append(el);const sheet={number:dim.page,width:dim.width,height:dim.height,el,canvas};sheets.push(sheet);const option=new Option(`${dim.page} / ${dimensions.length}`,dim.page);$('page').add(option);for(const config of configs.filter(c=>c.page===dim.page))mount(config,sheet);observer.observe(el);}
  $('message').hidden=true;document.body.classList.add('ready');
  const header = document.querySelector('.reader-header');
  const measureHeader = () => document.documentElement.style.setProperty('--reader-header-height',header.offsetHeight+'px');
  measureHeader();
  new ResizeObserver(measureHeader).observe(header);
  const initialPage=Number(location.hash.replace('#page-',''));if(initialPage>=1&&initialPage<=sheets.length)requestAnimationFrame(()=>sheets[initialPage-1].el.scrollIntoView({block:'start'}));
  $('page').onchange=()=>sheets[Number($('page').value)-1].el.scrollIntoView({behavior:'smooth',block:'start'});
  $('compare').onclick=()=>{globalOriginal=!globalOriginal;$('compare').textContent=globalOriginal?'返回动态':'查看原图';$('compare').setAttribute('aria-pressed',String(globalOriginal));if(!globalOriginal)actors.forEach(a=>a.original=false);actors.forEach(update);};
  function setZoom(value){
    const anchor=sheets.find(({el})=>el.getBoundingClientRect().bottom>innerHeight/2)?.el;
    const top=anchor?.getBoundingClientRect().top;
    zoom=Math.max(.5,Math.min(2,value));
    $('pages').style.setProperty('--zoom',zoom);
    $('zoom').textContent=`${Math.round(zoom*100)}%`;
    if(anchor)window.scrollBy(0,anchor.getBoundingClientRect().top-top);
    requestAnimationFrame(resize);
  }
  $('zoomIn').onclick=()=>setZoom(zoom+.25);$('zoomOut').onclick=()=>setZoom(zoom-.25);
  let scrollPending=false;window.addEventListener('scroll',()=>{if(scrollPending)return;scrollPending=true;requestAnimationFrame(()=>{scrollPending=false;let best=0,current=1;for(const s of sheets){const r=s.el.getBoundingClientRect();const visible=Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(header.offsetHeight,r.top));if(visible>best){best=visible;current=s.number;}}$('page').value=current;});},{passive:true});
  let timer;window.addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(resize,180);});document.addEventListener('visibilitychange',()=>actors.forEach(update));document.addEventListener('fullscreenchange',()=>actors.forEach(a=>{a.el.querySelector('.video-tools button:last-child').textContent=document.fullscreenElement===a.el?'退出全屏':'全屏 ↗';update(a);}));
  new ResizeObserver(resize).observe($('pages'));
  function watchDpr(){const mq=matchMedia(`(resolution: ${devicePixelRatio}dppx)`);mq.addEventListener('change',()=>{resize();watchDpr();},{once:true});}watchDpr();
}catch(e){console.error(e);notice(`作品集载入失败：${e.message}。请确认已通过 HTTP 打开，且静态资源可以访问。`);}
