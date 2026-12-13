const asset = name => new URL('./vendor/'+name,import.meta.url).href;
let renderer;

export function pdfRenderer() {
  const modern = typeof Promise.withResolvers === 'function' &&
    typeof Uint8Array.prototype.toHex === 'function' &&
    typeof Map.prototype.getOrInsertComputed === 'function';
  return renderer ??= (modern ? import('./vendor/pdf.mjs') : import('./vendor/legacy/pdf.mjs'))
    .then(pdf=>{
      pdf.GlobalWorkerOptions.workerSrc=asset(modern?'pdf.worker.mjs':'legacy/pdf.worker.mjs');
      return pdf;
    });
}

export function pdfSource({icc=false,onStatus}) {
  let documentPromise;
  return {
    open(){
      if (documentPromise) return documentPromise;
      documentPromise=(async()=>{
        onStatus?.('正在加载高清 PDF…',false);
        const {getDocument}=await pdfRenderer();
        const task=getDocument({url:'assets/portfolio.pdf',cMapUrl:asset('cmaps/'),cMapPacked:true,
          standardFontDataUrl:asset('standard_fonts/'),wasmUrl:asset('wasm/'),
          ...(icc&&{iccUrl:asset('arc-icc/')}),
          disableStream:true,disableAutoFetch:true,rangeChunkSize:524288});
        let reported=0;
        task.onProgress=({loaded})=>{
          const mib=Math.floor(loaded/1048576);
          if(mib>reported){
            reported=mib;
            onStatus?.('正在加载高清 PDF · 已读取 '+mib+' MiB',false);
          }
        };
        let timer;
        const timeout=new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(new Error('PDF connection timed out')),35000);
        });
        try {
          const doc=await Promise.race([task.promise,timeout]);
          task.onProgress=null;
          onStatus?.('',false);
          return doc;
        } catch(error) {
          void task.destroy().catch(()=>{});
          throw error;
        } finally {clearTimeout(timer);}
      })().catch(error=>{
        documentPromise=null;
        onStatus?.('高清 PDF 暂未加载，仍可浏览页面预览。',true);
        throw error;
      });
      return documentPromise;
    }
  };
}

export function showPreview(sheet,variant,page,onLoad) {
  if(sheet.el.querySelector('.page-preview')) return;
  const image=new Image();
  image.className='page-preview';
  image.alt='';
  image.decoding='async';
  image.addEventListener('load',()=>{
    image.classList.add('preview-ready');
    sheet.el.classList.add('preview-visible');
    onLoad?.();
  },{once:true});
  image.addEventListener('error',()=>image.remove(),{once:true});
  sheet.el.prepend(image);
  image.src='assets/pages/'+variant+'/'+String(page).padStart(2,'0')+'.webp';
}
