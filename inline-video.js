export function configureInlineVideo(video,{muted=true,loop=true}={}) {
  video.muted=video.defaultMuted=muted;
  video.loop=loop;
  video.playsInline=true;
  video.setAttribute('playsinline','');
  video.setAttribute('webkit-playsinline','');
}

export function onVideoFrame(video,show) {
  let shown=false;
  const reveal=()=>{
    if(shown || video.readyState<2 || video.paused) return;
    shown=true;
    show();
  };
  if(video.requestVideoFrameCallback) {
    const id=video.requestVideoFrameCallback(reveal);
    setTimeout(()=>{
      video.cancelVideoFrameCallback?.(id);
      reveal();
    },240);
  } else reveal();
}
