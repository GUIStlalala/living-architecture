import {pdfSource,showPreview} from './pdf-loading.js';
import {configureInlineVideo,onVideoFrame,requestVideoPlayback} from './inline-video.js';
const $=id=>document.getElementById(id),sheets=[],actors=[];
const touch=matchMedia('(pointer: coarse)').matches;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
let zoom=1,globalOriginal=false,queue=Promise.resolve(),pdfFailure=false;
let mobileSlots=new Set();
function notice(text,failed=false){
  $('pdf-status').textContent=text;
  $('retry-pdf').hidden=!failed;
  $('message').hidden=!text;
}
const source=pdfSource({onStatus(text,failed){pdfFailure=failed;notice(text,failed);}});
function retry(){
  pdfFailure=false;
  $('retry-pdf').hidden=true;
  resize();
}
$('retry-pdf').onclick=retry;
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
function update(actor,manual=false){
  const original=globalOriginal||actor.original;
  const {video,el}=actor;
  el.classList.toggle('original',original);
  actor.compare.textContent=original?'返回动态':'原图';
  actor.state.textContent=!original&&actor.failed?'视频暂不可用':'';
  el.classList.toggle('blocked',!original&&!!(actor.blocked||actor.failed));
  actor.overlay.hidden=original||(!actor.blocked&&!actor.failed);
  actor.overlay.setAttribute('aria-label',actor.failed?'重试播放视频':'播放视频');
  const hasPage=actor.sheet.el.matches('.rendered,.preview-visible');
  const eligible=!touch||mobileSlots.has(actor)||manual||document.fullscreenElement===el;
  const should=hasPage&&eligible&&(actor.visible||manual||document.fullscreenElement===el)&&!document.hidden&&
    !actor.paused&&!original&&!actor.failed&&(!actor.blocked||manual);
  actor.play.textContent=should&&actor.loading?'加载中…':!should||video.paused||!el.classList.contains('has-frame')?'播放':'暂停';
  if(!should){
    actor.attempt++;
    actor.loading=false;
    video.autoplay=false;
    video.pause();
    return;
  }
  if((actor.loading||!video.paused)&&!manual) return;
  const attempt=++actor.attempt;
  actor.loading=true;
  actor.play.textContent='加载中…';
  requestVideoPlayback(video,actor.src,manual)?.then(()=>{
    if(attempt!==actor.attempt)return;
    actor.blocked=false;
    actor.state.textContent='';
    actor.overlay.hidden=true;
    el.classList.remove('blocked');
  }).catch(error=>{
    if(error.name==='AbortError'||attempt!==actor.attempt)return;
    actor.blocked=true;
    actor.loading=false;
    actor.overlay.hidden=false;
    el.classList.remove('tools-open');
    video.autoplay=false;
    const needsRetry=error.name!=='NotAllowedError';
    actor.state.textContent=needsRetry?'视频暂不可用':'';
    actor.overlay.setAttribute('aria-label',needsRetry?'重试播放视频':'播放视频');
    actor.play.textContent='播放';
    el.classList.add('blocked');
  });
}
function updateVisibleMedia(preferred){
  if(touch){
    const center=innerHeight/2;
    const ordered=actors.filter(actor=>actor.visible&&!actor.paused&&!actor.failed&&!actor.original&&
      actor.sheet.el.matches('.preview-visible,.rendered')).map(actor=>{
        const b=actor.el.getBoundingClientRect();
        return {actor,distance:actor===preferred?-1:Math.abs((b.top+b.bottom)/2-center)};
      }).sort((a,b)=>a.distance-b.distance);
    mobileSlots=new Set(ordered.slice(0,2).map(item=>item.actor));
  }
  if(preferred)update(preferred,true);
  actors.forEach(actor=>{if(actor!==preferred)update(actor);});
}
function attachVideoTools(region,toolbar){
  let timer,mouseOnTools=false;
  const reveal=()=>{
    if(region.classList.contains('blocked'))return;
    region.classList.add('tools-open');
    clearTimeout(timer);
    timer=setTimeout(()=>{
      if(!mouseOnTools&&!toolbar.querySelector(':focus-visible')){
        region.classList.remove('tools-open');
      }
    },2500);
  };
  region.tabIndex=0;
  region.addEventListener('pointermove',event=>{if(event.pointerType==='mouse')reveal();});
  region.addEventListener('pointerenter',event=>{if(event.pointerType==='mouse')reveal();});
  region.addEventListener('click',event=>{if(!event.target.closest('.play-overlay'))reveal();});
  region.addEventListener('focusin',event=>{if(event.target.matches(':focus-visible'))reveal();});
  toolbar.addEventListener('focusout',reveal);
  toolbar.addEventListener('pointerenter',event=>{if(event.pointerType==='mouse')mouseOnTools=true;});
  toolbar.addEventListener('pointerleave',event=>{if(event.pointerType==='mouse'){mouseOnTools=false;reveal();}});
  toolbar.addEventListener('pointerdown',()=>clearTimeout(timer));
  toolbar.addEventListener('pointerup',reveal);
  toolbar.addEventListener('pointercancel',reveal);
}
function mount(config,sheet){const r=config.pdfRect;config={...config,rect:{x:r.x/sheet.width,y:r.y/sheet.height,width:r.width/sheet.width,height:r.height/sheet.height}};
  const el=document.createElement('section');el.className='motion';el.id=config.id;el.setAttribute('aria-label',`${config.title}动态画面`);for(const [k,v]of Object.entries({left:config.rect.x,top:config.rect.y,width:config.rect.width,height:config.rect.height}))el.style[k]=`${v*100}%`;
  const video=document.createElement('video');configureInlineVideo(video,config);video.preload='none';video.style.objectFit=config.fit;video.style.objectPosition=config.objectPosition;video.setAttribute('aria-label',config.title);el.append(video);
  if(config.sourceInset)video.style.setProperty('--source-view-box',`inset(${config.sourceInset.map(value=>value+'%').join(' ')})`);
  applyVideoColor(video,config.id,config.colorCorrection);
  const preview=document.createElement('img');preview.className='original-preview';preview.alt=`${config.title}原图`;el.append(preview);
  const state=document.createElement('span');state.className='video-state';el.append(state);
  const toolbar=document.createElement('div');toolbar.className='video-tools';const buttons=['暂停','原图','全屏 ↗'].map(text=>{const b=document.createElement('button');b.textContent=text;toolbar.append(b);return b;});el.append(toolbar);sheet.el.append(el);
  const overlay=document.createElement('button');overlay.type='button';overlay.className='play-overlay';overlay.setAttribute('aria-label','播放视频');overlay.hidden=true;el.append(overlay);
  attachVideoTools(el,toolbar);
  const actor={...config,sheet,el,video,state,preview,overlay,play:buttons[0],compare:buttons[1],paused:!config.autoplay||reduced.matches,original:false,visible:false,attempt:0};actors.push(actor);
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
  buttons[0].onclick=overlay.onclick=()=>{
    actor.paused=!actor.blocked&&!actor.failed&&el.classList.contains('has-frame')&&!video.paused;
    actor.blocked=false;
    actor.failed=false;
    updateVisibleMedia(actor);
  };buttons[1].onclick=()=>{if(globalOriginal){globalOriginal=false;actor.original=false;$('compare').textContent='查看原图';$('compare').setAttribute('aria-pressed','false');}else actor.original=!actor.original;actors.forEach(actor=>update(actor));};
  buttons[2].onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else{await el.requestFullscreen();sheet.forceRender=true;try{await render(sheet);}finally{sheet.forceRender=false;}const c=sheet.canvas,r=config.rect;const crop=document.createElement('canvas');crop.width=Math.round(c.width*r.width);crop.height=Math.round(c.height*r.height);crop.getContext('2d').drawImage(c,c.width*r.x,c.height*r.y,c.width*r.width,c.height*r.height,0,0,crop.width,crop.height);preview.src=crop.toDataURL();}}catch{notice('当前浏览器未能进入全屏，请使用浏览器全屏查看。');}};
  video.addEventListener('playing',()=>onVideoFrame(video,()=>{
    el.classList.add('has-frame');actor.loading=false;actor.play.textContent='暂停';
  }));
  video.addEventListener('error',()=>{el.classList.remove('has-frame');actor.failed=true;update(actor);});
  const observer=new IntersectionObserver(entries=>{actor.visible=entries[0].intersectionRatio>=config.visibilityThreshold;if(!actor.visible)actor.blocked=false;if(touch)updateVisibleMedia();else update(actor);},{threshold:[0,config.visibilityThreshold]});observer.observe(el);update(actor);
}
function renderPlan(sheet){const cssWidth=sheet.el.getBoundingClientRect().width,cssHeight=cssWidth*sheet.height/sheet.width;
  const ratio=Math.min(Math.max(2,devicePixelRatio||1),(touch?4096:16384)/Math.max(cssWidth,cssHeight),Math.sqrt((touch?8:24)*1024*1024/(cssWidth*cssHeight)));
  return {target:Math.ceil(cssWidth*ratio),ratio};}
function drawCaptions(sheet,image=sheet.canvas){
  for(const actor of sheet.motionActors||[]){
    for(const {patch,coords:[x,y,w,h]} of actor.captions){
      const iw=image.naturalWidth||image.width,ih=image.naturalHeight||image.height;
      patch.width=Math.ceil(w*iw);
      patch.height=Math.ceil(h*ih);
      patch.getContext('2d').drawImage(image,x*iw,y*ih,w*iw,h*ih,0,0,patch.width,patch.height);
    }
  }
}
function releaseFar(){
  for(const sheet of sheets){
    if(sheet.task||sheet.hd||sheet.motionActors?.some(a=>a.el===document.fullscreenElement))continue;
    if(sheet.canvas.width>1){
      sheet.canvas.width=sheet.canvas.height=1;
      sheet.renderedWidth=0;
      sheet.el.classList.remove('rendered');
      const image=sheet.el.querySelector('.preview-ready');
      if(image) drawCaptions(sheet,image);
    }
    if(sheet.near)continue;
    for(const actor of sheet.motionActors||[]){
      if(actor.video.paused&&actor.video.hasAttribute('src')){
        actor.video.removeAttribute('src');
        actor.video.load();
        actor.el.classList.remove('has-frame');
      }
    }
  }
}
async function render(sheet){
  if(sheet.task)await sheet.task;
  const {target,ratio}=renderPlan(sheet);
  if(sheet.renderedWidth===target)return;
  sheet.task=(async()=>{
    const started=performance.now(),pdf=await source.open();
    if(pdf.numPages!==sheets.length)throw Error('PDF 页数与页面配置不一致');
    if(!sheet.hd&&!sheet.motionActors?.some(a=>a.el===document.fullscreenElement)&&!sheet.forceRender)return;
    const page=await pdf.getPage(sheet.number),viewport=page.getViewport({scale:target/page.getViewport({scale:1}).width});
    const canvas=document.createElement('canvas');
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
    sheet.canvas.replaceWith(canvas);sheet.canvas=canvas;drawCaptions(sheet);
    sheet.renderedWidth=target;sheet.el.dataset.renderRatio=ratio;
    sheet.el.dataset.renderMs=Math.round(performance.now()-started);
    sheet.el.classList.add('rendered');
    page.cleanup();
    if(touch)updateVisibleMedia();else (sheet.motionActors||[]).forEach(actor=>update(actor));
  })();
  try{await sheet.task;}finally{sheet.task=null;}
  releaseFar();
  if(sheet.hd&&sheet.renderedWidth!==renderPlan(sheet).target)enqueue(sheet);
}
function enqueue(sheet){
  if(sheet.queued||pdfFailure)return;
  sheet.queued=true;
  queue=queue.then(async()=>{
    sheet.queued=false;
    if(sheet.hd&&!pdfFailure)await render(sheet);
  }).catch(error=>{
    pdfFailure=true;
    notice('高清 PDF 暂未加载，仍可浏览页面预览。',true);
  });
}
function visiblePages(){
  const top=document.querySelector('.reader-header').offsetHeight;
  return sheets.map(sheet=>{
    const box=sheet.el.getBoundingClientRect();
    return {sheet,visible:Math.min(innerHeight,box.bottom)-Math.max(top,box.top)};
  }).filter(item=>item.visible>0).sort((a,b)=>b.visible-a.visible);
}
function resize(){
  const visible=visiblePages();
  const next=new Set(visible.slice(0,touch?2:3).map(x=>x.sheet));
  for(const sheet of sheets)sheet.hd=next.has(sheet);
  for(const sheet of next)enqueue(sheet);
  releaseFar();
}

try{
  const [dimensions,configs]=await Promise.all([fetch('pages.json').then(r=>r.json()),fetch('videos.json').then(r=>r.json())]);
  const maxWidth=Math.max(...dimensions.map(p=>p.width));
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      const sheet=sheets.find(s=>s.el===entry.target);
      sheet.near=entry.isIntersecting;
      if(sheet.near)showPreview(sheet,'reader',sheet.number,()=>{
        if(!sheet.renderedWidth)drawCaptions(sheet,sheet.el.querySelector('.page-preview'));
        if(touch)updateVisibleMedia();else (sheet.motionActors||[]).forEach(actor=>update(actor));
      });
    }
    releaseFar();
  },{rootMargin:touch?'160px 0px':'350px 0px'});
  for(const dim of dimensions){const el=document.createElement('article');el.className='sheet';el.id=`page-${dim.page}`;el.style.width=`${dim.width/maxWidth*100}%`;el.style.aspectRatio=`${dim.width}/${dim.height}`;el.setAttribute('aria-label',`PDF 第 ${dim.page} 页`);const canvas=document.createElement('canvas');canvas.width=canvas.height=1;el.append(canvas);const placeholder=document.createElement('div');placeholder.className='placeholder';placeholder.textContent=`PDF · ${dim.page} / ${dimensions.length}`;el.append(placeholder);$('pages').append(el);const sheet={number:dim.page,width:dim.width,height:dim.height,el,canvas};sheets.push(sheet);const option=new Option(`${dim.page} / ${dimensions.length}`,dim.page);$('page').add(option);for(const config of configs.filter(c=>c.page===dim.page))mount(config,sheet);observer.observe(el);}
  $('message').hidden=true;document.body.classList.add('ready');
  const header = document.querySelector('.reader-header');
  const measureHeader = () => document.documentElement.style.setProperty('--reader-header-height',header.offsetHeight+'px');
  measureHeader();
  new ResizeObserver(measureHeader).observe(header);
  const initialPage=Number(location.hash.replace('#page-',''));requestAnimationFrame(()=>{if(initialPage>=1&&initialPage<=sheets.length)sheets[initialPage-1].el.scrollIntoView({block:'start'});setTimeout(resize,550);});
  $('page').onchange=()=>sheets[Number($('page').value)-1].el.scrollIntoView({behavior:'smooth',block:'start'});
  $('compare').onclick=()=>{globalOriginal=!globalOriginal;$('compare').textContent=globalOriginal?'返回动态':'查看原图';$('compare').setAttribute('aria-pressed',String(globalOriginal));if(!globalOriginal)actors.forEach(a=>a.original=false);actors.forEach(actor=>update(actor));};
  function setZoom(value){
    const anchor=visiblePages()[0]?.sheet.el;
    const top=anchor?.getBoundingClientRect().top;
    zoom=Math.max(.5,Math.min(2,value));
    $('pages').style.setProperty('--zoom',zoom);
    $('zoom').textContent=`${Math.round(zoom*100)}%`;
    requestAnimationFrame(()=>{
      if(anchor)window.scrollTo({top:window.scrollY+anchor.getBoundingClientRect().top-top,behavior:'instant'});
      resize();
    });
  }
  $('zoomIn').onclick=()=>setZoom(zoom+.25);$('zoomOut').onclick=()=>setZoom(zoom-.25);
  let scrollPending=false,scrollRender;window.addEventListener('scroll',()=>{clearTimeout(scrollRender);scrollRender=setTimeout(resize,200);if(scrollPending)return;scrollPending=true;requestAnimationFrame(()=>{scrollPending=false;let best=0,current=1;for(const s of sheets){const r=s.el.getBoundingClientRect();const visible=Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(header.offsetHeight,r.top));if(visible>best){best=visible;current=s.number;}}$('page').value=current;});},{passive:true});
  let timer;window.addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(resize,180);});document.addEventListener('visibilitychange',()=>actors.forEach(actor=>update(actor)));document.addEventListener('fullscreenchange',()=>actors.forEach(a=>{a.el.querySelector('.video-tools button:last-child').textContent=document.fullscreenElement===a.el?'退出全屏':'全屏 ↗';update(a);}));
  reduced.addEventListener('change',()=>{if(reduced.matches)actors.forEach(a=>{a.paused=true;update(a);});});
  function watchDpr(){const mq=matchMedia(`(resolution: ${devicePixelRatio}dppx)`);mq.addEventListener('change',()=>{resize();watchDpr();},{once:true});}watchDpr();
}catch(e){console.error(e);notice(`作品集载入失败：${e.message}。请确认已通过 HTTP 打开，且静态资源可以访问。`);}
