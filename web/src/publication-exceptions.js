// Capability review only: these are not remote publication jobs or verified failures.
// Keep one entry per action/platform; never create duplicate warnings per Reel.
export const PUBLICATION_EXCEPTIONS = Object.freeze([
 {id:'fb-auto-tags',platform:'facebook',format:'video',label:'Etiquetas automáticas',reason:'Control de Meta Business Suite sin equivalencia verificada en Page Video Reels. Distinto de hashtags y declaración IA.',status:'ui_review',url:'https://business.facebook.com/'},
 {id:'fb-cover-srt',platform:'facebook',format:'narrated',label:'Portada y SRT ES/EN',reason:'Probar endpoints de miniaturas y subtítulos con Reel y cuenta autorizados.',status:'api_test',url:'https://business.facebook.com/'},
 {id:'fb-story-playlist-remix',platform:'facebook',format:'video',label:'Historia, lista y remix',reason:'Solo si el propietario los solicita; verificar equivalencia oficial antes de habilitar.',status:'optional',url:'https://business.facebook.com/'},
 {id:'ig-cover',platform:'instagram',format:'video',label:'Portada personalizada',reason:'cover_url exige alojamiento público; usar fotograma autorizado o selección manual sin guardar archivos.',status:'ui_review',url:'https://business.facebook.com/'},
 {id:'ig-srt',platform:'instagram',format:'narrated',label:'Subtítulos externos',reason:'No se ha documentado carga SRT independiente para Reels; conservar SRT para análisis y revisar subtítulos en la app si se requieren.',status:'ui_review',url:'https://business.facebook.com/'},
 {id:'ig-photos',platform:'instagram',format:'photos',label:'Carrusel de 10 imágenes',reason:'La API requiere URL pública de cada imagen; con Zero Storage usar Meta Business Suite.',status:'manual',url:'https://business.facebook.com/'},
 {id:'yt-short-cover',platform:'youtube',format:'video',label:'Miniatura del Short',reason:'thumbnails.set admite Shorts después del procesamiento; probar autorización y resultado antes de habilitar.',status:'api_test',url:'https://studio.youtube.com/'},
 {id:'yt-srt',platform:'youtube',format:'narrated',label:'Pistas SRT español e inglés',reason:'Probar captions.insert con permiso y cuenta; no solicitar SRT al montaje musical.',status:'api_test',url:'https://studio.youtube.com/'},
 {id:'yt-community',platform:'youtube',format:'photos',label:'Publicación de Comunidad',reason:'posts.insert está en piloto limitado a proyectos aprobados. Sin acceso confirmado, preparar texto e imágenes para publicación manual en YouTube.',status:'manual',url:'https://www.youtube.com/'},
 {id:'tt-approval',platform:'tiktok',format:'any',label:'API y autorización',reason:'Integración y elegibilidad pendientes. No se afirma acceso ni publicación pública.',status:'blocked',url:'https://developers.tiktok.com/'},
 {id:'tt-music',platform:'tiktok',format:'video',label:'Música suave y volumen',reason:'Elegir música autorizada y conservar voz inteligible en el editor oficial; Direct Post no documenta selección de pista y mezcla.',status:'ui_review',url:'https://www.tiktok.com/'},
 {id:'tt-photo-music',platform:'tiktok',format:'photos',label:'Sonido del carrusel',reason:'auto_add_music permite música recomendada si Direct Post está autorizado; elegir sonido viral específico requiere revisión en la app oficial.',status:'ui_review',url:'https://www.tiktok.com/'},
 {id:'tt-photos',platform:'tiktok',format:'photos',label:'Carrusel de fotos',reason:'Direct Post de fotos requiere URLs de dominio verificado; sin alojamiento usar flujo oficial manual.',status:'manual',url:'https://www.tiktok.com/'}
].map(Object.freeze));
export function relevantExceptions(pieces){
 const active=new Map();
 for(const p of pieces??[]){
  const format=p.format;
  if(!['narrated','music','photos'].includes(format))continue;
  for(const network of new Set(p.networks??[])){
   for(const x of PUBLICATION_EXCEPTIONS){
    if(x.platform!==network||x.status==='optional')continue;
    if(x.format==='any'||x.format===format||(x.format==='video'&&format!=='photos'))active.set(x.id,x);
   }
  }
 }
 return [...active.values()];
}
