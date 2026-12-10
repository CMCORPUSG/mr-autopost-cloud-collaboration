// Local preview only: no network, no persistence, no autoplay. One object URL at a time.
export function previewKind(name, mime = '') {
  const n = String(name).toLowerCase();
  if (/\.mp4$/.test(n) && (!mime || mime === 'video/mp4')) return 'video';
  if (/\.(jpg|jpeg|png)$/.test(n) && (!mime || ['image/jpeg','image/png'].includes(mime))) return 'image';
  return null;
}
export function createLocalPreview({ url = URL, document: doc = document } = {}) {
  let active = null;
  const clear = () => {
    if (!active) return;
    const { node, href } = active;
    active = null;
    if (node.tagName === 'VIDEO') { node.pause(); node.removeAttribute('src'); node.load(); }
    else node.removeAttribute('src');
    node.remove();
    url.revokeObjectURL(href);
  };
  const show = (file, host) => {
    clear();
    const kind = previewKind(file?.name, file?.type);
    if (!kind || !host || !file?.size) return false;
    const node = doc.createElement(kind === 'video' ? 'video' : 'img');
    node.className = 'local-media';
    if (kind === 'video') { node.controls = true; node.preload = 'metadata'; node.playsInline = true; }
    else { node.alt = file.name; node.decoding = 'async'; }
    const href = url.createObjectURL(file);
    active = { node, href };
    node.addEventListener('error', () => {
      if (active?.node !== node) return;
      clear();
      host.textContent = 'El navegador no pudo reproducir este archivo.';
    }, { once: true });
    node.src = href;
    host.replaceChildren(node);
    return true;
  };
  return { show, clear };
}

// An image-only object URL pool for calendar and cover tiles. Never persists bytes.
export function createImageUrlPool({ url = URL } = {}) {
  const active = new Map();
  return {
    get(file) {
      if (!file?.size || file.size > 20 * 1024 * 1024 || previewKind(file.name, file.type) !== 'image') return null;
      if (!active.has(file)) active.set(file, url.createObjectURL(file));
      return active.get(file);
    },
    clear() { for (const href of active.values()) url.revokeObjectURL(href); active.clear(); }
  };
}

// Inline players share one playback budget; URLs are revoked at every route change.
// No video bytes are copied, uploaded or persisted. Native controls stay inside each card.
export function createInlineVideoPreviews({url=URL,document:doc=document}={}){
  const active=new Map();let playing=null;
  function mount(file,host,poster=null){
    if(!host||!file?.size||previewKind(file.name,file.type)!=='video'){if(host)host.textContent='Video no disponible';return false;}
    const node=doc.createElement('video'),href=url.createObjectURL(file);
    node.className='inline-video-player';node.controls=true;node.playsInline=true;node.preload='metadata';
    node.setAttribute('aria-label',file.name);
    if(poster)node.poster=poster;
    const msg=doc.createElement('small');msg.className='inline-video-status';msg.textContent='';msg.setAttribute('role','status');
    node.addEventListener('play',()=>{if(playing&&playing!==node)playing.pause();playing=node;});
    node.addEventListener('pause',()=>{if(playing===node)playing=null;});
    node.addEventListener('ended',()=>{if(playing===node)playing=null;});
    node.addEventListener('loadedmetadata',()=>{msg.textContent=node.videoHeight&&node.videoWidth?node.videoWidth+' × '+node.videoHeight+' · '+Math.round(node.duration||0)+' s':'';if(node.videoWidth&&node.videoHeight){node.style.aspectRatio=node.videoWidth+' / '+node.videoHeight;node.style.setProperty('--mr-video-ratio',String(node.videoWidth/node.videoHeight));host.classList.toggle('is-landscape',node.videoWidth>node.videoHeight);host.classList.add('has-metadata');}});
    node.addEventListener('error',()=>{msg.textContent='No se pudo reproducir este MP4 en el navegador.';});
    active.set(node,href);host.replaceChildren(node,msg);node.src=href;return true;
  }
  function clear(){for(const [node,href] of active){node.pause();node.removeAttribute('src');node.removeAttribute('poster');node.load();url.revokeObjectURL(href);}active.clear();playing=null;}
  return {mount,clear};
}

// Blob URL de un solo uso para leer un original en memoria (p. ej. extraer fotogramas); se revoca siempre.
export async function withObjectUrl(file,use,{url=URL}={}){
  const href=url.createObjectURL(file);
  try{return await use(href);}finally{url.revokeObjectURL(href);}
}
