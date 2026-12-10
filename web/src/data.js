// Datos FICTICIOS para el prototipo. Nada aquí es real: sin cuentas, sin métricas, sin contenido.
export const CHANNELS = [
  { id: 'demo', nombre: 'Canal de prueba', tema: 'Crímenes reales, misterio y documental', fb: 'simulada', ig: 'simulada', color: '#7c5cff',
    // Cuentas FICTICIAS: identidad por ID (la cuenta de destino se valida por ID, nunca por nombre).
    cuentas: { facebook: { accountId: 'sim-fb-demo', remoteId: 'SIM-PAGE-0001' }, instagram: { accountId: 'sim-ig-demo', remoteId: 'SIM-IG-0001' } } },
  ...Array.from({ length: 9 }, (_, i) => ({ id: `canal-${i + 2}`, nombre: `Canal ${i + 2} (reservado)`, tema: 'Sin configurar', fb: 'sin conectar', ig: 'sin conectar', color: '#64748b' })),
];

export const SAMPLE_FILES = [
  ...Array.from({ length: 7 }, (_, i) => `video-${String(i + 1).padStart(2, '0')}.mp4`),
  ...Array.from({ length: 7 }, (_, i) => `video-${String(i + 1).padStart(2, '0')}.jpg`),
  ...Array.from({ length: 7 }, (_, i) => `video-${String(i + 1).padStart(2, '0')}.es.srt`),
  ...Array.from({ length: 7 }, (_, i) => `video-${String(i + 1).padStart(2, '0')}.en.srt`),
  ...Array.from({ length: 10 }, (_, i) => `${String(i + 1).padStart(3, '0')}.jpg`),
  'carrusel.mp4', 'carrusel.jpg', 'carrusel.es.srt', 'carrusel.en.srt', 'guion-completo.docx', 'fuentes-creditos.txt',
].map((name) => ({ name, size: 0 }));

const DAILY = Array.from({ length: 90 }, (_, i) => {
  const wave = Math.sin(i / 6) * 420 + Math.cos(i / 11) * 260;
  const growth = i * 18;
  return {
    day: i + 1,
    facebook: Math.round(5200 + growth + wave),
    instagram: Math.round(4700 + growth * .9 + wave * .8),
    tiktok: Math.round(2100 + growth * .55 + Math.sin(i / 4) * 300),
    youtube: Math.round(2600 + growth * .62 + Math.cos(i / 5) * 280),
    alcance: Math.round(9800 + growth * 1.7 + wave * 1.4),
    impresiones: Math.round(16400 + growth * 2.4 + wave * 1.8),
    interacciones: Math.round(840 + growth * .22 + Math.sin(i / 3) * 90),
    seguidores: Math.round(42 + i * .8 + Math.sin(i / 7) * 8),
    retencion: Math.round((58 + Math.sin(i / 8) * 6 + i * .04) * 10) / 10,
  };
});
const weeklySum = (key) => Array.from({ length: 6 }, (_, w) => DAILY.slice(48 + w * 7, 55 + w * 7).reduce((a, r) => a + r[key], 0));
const totalOf = (key) => DAILY.reduce((a, r) => a + r[key], 0);

export const STATS = {
  aviso: 'Datos ficticios de demostración',
  semanas: ['S-5', 'S-4', 'S-3', 'S-2', 'S-1', 'Esta'],
  // Semanas derivadas de la misma serie diaria sintética: una sola fuente coherente.
  series: { Facebook: weeklySum('facebook'), Instagram: weeklySum('instagram'), TikTok: weeklySum('tiktok'), YouTube: weeklySum('youtube') },
  tendencia: Array.from({ length: 6 }, (_, w) => ['facebook', 'instagram', 'tiktok', 'youtube'].reduce((a, k) => a + weeklySum(k)[w], 0)),
  plataformas: [
    { key: 'facebook', label: 'Facebook', value: totalOf('facebook') },
    { key: 'instagram', label: 'Instagram', value: totalOf('instagram') },
    { key: 'tiktok', label: 'TikTok', value: totalOf('tiktok') },
    { key: 'youtube', label: 'YouTube', value: totalOf('youtube') },
  ],
  tipos: [
    { label: 'Reels', value: 15400 },
    { label: 'Carruseles', value: 6200 },
    { label: 'Fotos', value: 3000 },
    { label: 'Shorts', value: 4100 },
  ],
  heatmap: [
    { label: '09h', values: [1, 2, 2, 3, 2, 1, 1] },
    { label: '13h', values: [2, 3, 3, 4, 3, 2, 2] },
    { label: '19h', values: [3, 4, 4, 4, 4, 3, 2] },
    { label: '21h', values: [2, 3, 4, 3, 4, 3, 2] },
  ],
  dias: ['L', 'M', 'X', 'J', 'V', 'S', 'D'],
  mejoresHorarios: ['19:00 · Reels', '13:00 · Carruseles', '21:00 · Shorts'],
  daily: DAILY,
  contentRanking: [
    { id: 'demo-1', titulo: 'El expediente que sigue abierto', plataforma: 'Instagram', formato: 'Reel', vistas: 48200, alcance: 39100, interacciones: 4210, retencion: 71, fecha: '2026-11-28' },
    { id: 'demo-2', titulo: 'La llamada que nadie grabó', plataforma: 'Facebook', formato: 'Reel', vistas: 41700, alcance: 35200, interacciones: 3380, retencion: 66, fecha: '2026-11-25' },
    { id: 'demo-3', titulo: 'Diez láminas del caso Demo', plataforma: 'Instagram', formato: 'Carrusel', vistas: 28900, alcance: 24100, interacciones: 2960, retencion: 58, fecha: '2026-11-22' },
    { id: 'demo-4', titulo: 'Resumen en 45 segundos', plataforma: 'YouTube', formato: 'Short', vistas: 26400, alcance: 21900, interacciones: 1710, retencion: 63, fecha: '2026-11-20' },
    { id: 'demo-5', titulo: 'La pista del minuto siete', plataforma: 'TikTok', formato: 'Video', vistas: 19800, alcance: 16400, interacciones: 1420, retencion: 52, fecha: '2026-11-18' },
    { id: 'demo-6', titulo: 'Portada de archivo', plataforma: 'Facebook', formato: 'Foto', vistas: 8600, alcance: 7900, interacciones: 410, retencion: 0, fecha: '2026-11-15' },
  ],
  recommendations: [
    { id: 'rec-1', problema: 'Los Reels con pregunta inicial retienen más', evidencia: 'Retención DEMO 71 % frente a 58 % en carruseles', cambio: 'Abrir con una pregunta verificable en los primeros 3 segundos', agente: 'GPT', fecha: '2026-12-01', objetivo: 'Aumentar retención', esperado: '+5 puntos de retención', observado: 'N/D', aprobacion: 'Pendiente', confianza: 'Media', periodo: 'Últimos 30 días DEMO' },
    { id: 'rec-2', problema: 'El horario de 19:00 concentra interacción', evidencia: 'Mapa de calor DEMO con máximo a las 19:00', cambio: 'Priorizar 19:00 para Reels y 13:00 para carruseles', agente: 'Gemini', fecha: '2026-12-01', objetivo: 'Mejorar interacción', esperado: '+8 % de interacciones', observado: 'N/D', aprobacion: 'Pendiente', confianza: 'Media', periodo: 'Últimos 30 días DEMO' },
    { id: 'rec-3', problema: 'Las fotos aisladas rinden menos', evidencia: 'Ranking DEMO: foto 8,6 mil vistas frente a Reel 48,2 mil', cambio: 'Convertir fotos clave en carrusel con contexto', agente: 'Muse AI', fecha: '2026-12-01', objetivo: 'Priorizar formatos', esperado: 'Mayor alcance por pieza', observado: 'N/D', aprobacion: 'Pendiente', confianza: 'Baja', periodo: 'Últimos 30 días DEMO' },
  ],
};

export const PATTERN_LAB = {
  publication: { titulo: 'Reel DEMO de alto rendimiento', plataforma: 'Instagram', formato: 'Reel', vistas: 1000000, retencion: 78, duracion: '0:45', horario: '19:00', subtitulos: 'ES + EN dinámicos', portada: 'Alto contraste' },
  comparison: '12 publicaciones similares DEMO de crimen real y misterio',
  comparisonDimensions: ['Temática', 'Título', 'Descripción', 'Hashtags', 'Etiquetas', 'Gancho inicial', 'Duración', 'Ritmo narrativo', 'Audio', 'Subtítulos', 'Portada', 'Horario', 'Día', 'Plataforma', 'Retención', 'Reproducciones', 'Comentarios', 'Compartidos', 'Guardados', 'Interacciones'],
  patterns: [
    { id: 'gancho', patron: 'Gancho narrativo inicial', evidencia: 'La publicación analizada abre con una pregunta verificable; 8 de 12 comparables con gancho similar superaron la mediana de retención.', muestra: 'n=12', confianza: 'Media', metrica: 'Retención a 3 s', hipotesis: 'Una pregunta concreta en los primeros 3 segundos podría reducir el abandono inicial.', recomendacion: 'Probar dos aperturas equivalentes y comparar retención a 3 s antes de adoptar el patrón.', resultado: 'N/D', anterior: 'N/D', actual: 'N/D', validacion: 'Hipótesis sin validar', publicaciones: ['Reel DEMO A · 1.000.000 vistas', 'Reel DEMO B · 482.000 vistas', 'Reel DEMO C · 391.000 vistas'] },
    { id: 'duracion', patron: 'Duración de 45 segundos', evidencia: 'La pieza analizada dura 0:45; las comparables entre 40 y 50 segundos concentran la mayor finalización DEMO.', muestra: 'n=12', confianza: 'Baja', metrica: 'Finalización', hipotesis: 'Una duración cercana a 45 segundos podría equilibrar contexto y ritmo, sin demostrar causalidad.', recomendacion: 'Crear variantes de 35, 45 y 60 segundos con el mismo guion base.', resultado: 'N/D', anterior: 'N/D', actual: 'N/D', validacion: 'Hipótesis sin validar', publicaciones: ['Reel DEMO A · 0:45', 'Short DEMO D · 0:44', 'Video DEMO E · 0:49'] },
    { id: 'subtitulos', patron: 'Subtítulos dinámicos ES + EN', evidencia: 'La publicación analizada incluye subtítulos dinámicos; las comparables subtituladas registran más guardados DEMO.', muestra: 'n=12', confianza: 'Media', metrica: 'Guardados', hipotesis: 'Los subtítulos legibles podrían facilitar comprensión y guardado en reproducción sin audio.', recomendacion: 'Comparar subtítulos dinámicos frente a subtítulos estáticos manteniendo título y portada.', resultado: 'N/D', anterior: 'N/D', actual: 'N/D', validacion: 'Hipótesis sin validar', publicaciones: ['Reel DEMO A · ES + EN', 'Reel DEMO B · ES + EN', 'Reel DEMO F · ES'] },
    { id: 'portada', patron: 'Portada de alto contraste', evidencia: 'La portada analizada usa un rostro/objeto central y texto breve; 7 de 12 comparables con alto contraste superaron la mediana de clics DEMO.', muestra: 'n=12', confianza: 'Baja', metrica: 'Clics en portada', hipotesis: 'El contraste podría mejorar legibilidad en miniatura, pero la temática también influye.', recomendacion: 'Probar dos portadas por pieza y registrar clics sin cambiar el contenido.', resultado: 'N/D', anterior: 'N/D', actual: 'N/D', validacion: 'Hipótesis sin validar', publicaciones: ['Reel DEMO A · contraste alto', 'Reel DEMO C · contraste alto', 'Foto DEMO G · contraste bajo'] },
    { id: 'horario', patron: 'Horario de publicación 19:00', evidencia: 'La publicación analizada salió a las 19:00; el mapa DEMO concentra interacción entre 19:00 y 21:00.', muestra: 'n=12', confianza: 'Media', metrica: 'Interacciones', hipotesis: 'Publicar a las 19:00 podría coincidir con mayor disponibilidad de audiencia.', recomendacion: 'Alternar 13:00 y 19:00 en piezas comparables durante dos semanas DEMO.', resultado: 'N/D', anterior: 'N/D', actual: 'N/D', validacion: 'Hipótesis sin validar', publicaciones: ['Reel DEMO A · 19:00', 'Reel DEMO B · 19:00', 'Carrusel DEMO H · 13:00'] },
    { id: 'retencion', patron: 'Retención elevada sostenida', evidencia: 'La retención DEMO llega a 78 % y se mantiene tras el segundo 20; es una señal de resultado, no una causa demostrada.', muestra: 'n=12', confianza: 'Baja', metrica: 'Retención media', hipotesis: 'La estructura narrativa podría sostener atención, pero faltan experimentos controlados.', recomendacion: 'Marcar puntos de abandono y comparar estructura lineal frente a apertura con desenlace parcial.', resultado: 'N/D', anterior: 'N/D', actual: 'N/D', validacion: 'Hipótesis sin validar', publicaciones: ['Reel DEMO A · 78 %', 'Reel DEMO B · 71 %', 'Reel DEMO C · 66 %'] },
  ],
  experiments: [
    { original: 'Apertura descriptiva', propuesta: 'Pregunta verificable en 3 s', metrica: 'Retención a 3 s', periodo: '14 días DEMO', resultado: 'N/D', decision: 'Pendiente' },
    { original: 'Publicación a las 13:00', propuesta: 'Publicación a las 19:00', metrica: 'Interacciones', periodo: '14 días DEMO', resultado: 'N/D', decision: 'Pendiente' },
    { original: 'Portada con texto largo', propuesta: 'Portada de alto contraste y texto breve', metrica: 'Clics en portada', periodo: '10 piezas DEMO', resultado: 'N/D', decision: 'Pendiente' },
  ],
};

export const EDITORIAL_DEMO = [
  { id: 'cal-1', titulo: 'El expediente que sigue abierto', canal: 'Canal de prueba', red: 'Instagram', formato: 'Reel', hora: '19:00', duracion: '0:48', subtitulos: 'ES + EN', aprobacion: 'Aprobado', state: 'prepared', offsetDays: 0 },
  { id: 'cal-2', titulo: 'La llamada que nadie grabó', canal: 'Canal de prueba', red: 'Facebook', formato: 'Reel', hora: '13:00', duracion: '0:57', subtitulos: 'ES + EN', aprobacion: 'Pendiente', state: 'awaiting_transfer', offsetDays: 1 },
  { id: 'cal-3', titulo: 'Diez láminas del caso Demo', canal: 'Canal de prueba', red: 'Instagram', formato: 'Carrusel', hora: '13:00', duracion: '—', subtitulos: 'No aplica', aprobacion: 'Aprobado', state: 'action_required', offsetDays: 2 },
  { id: 'cal-4', titulo: 'Resumen en 45 segundos', canal: 'Canal de prueba', red: 'YouTube', formato: 'Short', hora: '21:00', duracion: '0:45', subtitulos: 'ES + EN', aprobacion: 'Pendiente', state: 'prepared', offsetDays: 3 },
  { id: 'cal-5', titulo: 'La pista del minuto siete', canal: 'Canal de prueba', red: 'TikTok', formato: 'Video', hora: '19:00', duracion: '1:02', subtitulos: 'ES', aprobacion: 'Revisar', state: 'blocked', offsetDays: 4 },
];

export const IA_ADAPTERS = [
  { id: 'gemini', nombre: 'Gemini', proveedor: 'Google', modelo: 'N/D', estado: 'incorporación posterior', especialidad: 'Análisis inicial y métricas', tarea: 'Analizar contenido, guiones, subtítulos, tendencias y comentarios', responsabilidades: ['Análisis inicial del contenido', 'Interpretación de guiones y subtítulos', 'Análisis multimodal autorizado', 'Métricas, tendencias y patrones', 'Interpretación de comentarios'], asignacion: 'Inicial configurable', evidencia: 'Sin resultados reales todavía', ultimaActividad: 'N/D', latencia: 'N/D', presupuesto: 'N/D', contexto: 'N/D', errores: 'Integración posterior' },
  { id: 'gpt', nombre: 'GPT', proveedor: 'OpenAI', modelo: 'N/D', estado: 'sin integración autorizada', especialidad: 'Estrategia editorial y SEO', tarea: 'Proponer estrategia, títulos, descripciones y hashtags', responsabilidades: ['Estrategia editorial', 'Títulos optimizados', 'Descripciones y hashtags', 'Etiquetas SEO', 'Recomendaciones y consolidación'], asignacion: 'Inicial configurable', evidencia: 'Sin resultados reales todavía', ultimaActividad: 'N/D', latencia: 'N/D', presupuesto: 'N/D', contexto: 'N/D', errores: 'Sin conexión real' },
  { id: 'claude', nombre: 'Claude', proveedor: 'Anthropic', modelo: 'N/D', estado: 'sin integración autorizada', especialidad: 'Calidad narrativa', tarea: 'Revisar coherencia, textos, ganchos y propuestas', responsabilidades: ['Calidad narrativa', 'Coherencia y corrección de textos', 'Evaluación de ganchos', 'Claridad de descripciones', 'Revisión crítica de propuestas'], asignacion: 'Inicial configurable', evidencia: 'Sin resultados reales todavía', ultimaActividad: 'N/D', latencia: 'N/D', presupuesto: 'N/D', contexto: 'N/D', errores: 'Sin conexión real' },
  { id: 'muse', nombre: 'Muse AI', proveedor: 'Meta', modelo: 'N/D', estado: 'sin integración autorizada', especialidad: 'Evaluación visual', tarea: 'Revisar portadas, presentación y composición', responsabilidades: ['Evaluación visual', 'Portadas', 'Presentación multimedia', 'Composición', 'Oportunidades de mejora'], asignacion: 'Inicial configurable', evidencia: 'Sin resultados reales todavía', ultimaActividad: 'N/D', latencia: 'N/D', presupuesto: 'N/D', contexto: 'N/D', errores: 'Sin conexión real' },
];

export const IA_FLOW = [
  { title: 'Análisis', text: 'Guion y SRT, sin videos por defecto' },
  { title: 'Propuestas', text: 'Títulos y descripciones independientes' },
  { title: 'Evaluación', text: 'Exactitud, claridad, políticas y costo' },
  { title: 'Consenso', text: 'Máximo dos rondas acotadas' },
  { title: 'Resultado', text: 'Revisión humana antes de aprobar' },
];

export const SOCIAL_OPTIMIZATION = {
  contenido: 'Reel DEMO: La llamada que no grabó',
  analisisGemini: ['Guion y SRT DEMO: pregunta inicial verificable en los primeros 3 segundos.', 'Metadatos DEMO: crimen real, misterio y documental; duración 0:45.', 'Comentarios DEMO: la audiencia pide contexto del minuto siete.', 'Métricas DEMO: retención alta cuando el gancho aparece antes del segundo 3.'],
  aportes: [
    { agente: 'GPT', aporte: 'Estrategia por plataforma, títulos, descripciones, hashtags y SEO.' },
    { agente: 'Claude', aporte: 'Revisión de coherencia, claridad y fuerza del gancho.' },
    { agente: 'Muse AI', aporte: 'Portada, composición y presentación visual por formato.' },
  ],
  criterios: ['Ajuste al formato de cada red', 'Claridad del gancho', 'Subtítulos ES + EN cuando aplica', 'Evidencia DEMO disponible', 'Aprobación humana pendiente'],
  propuestas: [
    { key: 'facebook', plataforma: 'Facebook', formato: 'Reel', titulo: 'La llamada que no quedó grabada', descripcion: 'Un expediente breve sobre la pista que aparece en el minuto siete. ¿Qué detalle revisarías primero?', hashtags: '#CanalDemo #CrimenReal #Misterio', gancho: 'Pregunta inicial: ¿por qué no quedó grabada la llamada?', recomendacion: 'Publicar como Reel con descripción contextual y comentario fijado de pregunta.', seleccion: 'Seleccionada para revisión humana' },
    { key: 'instagram', plataforma: 'Instagram', formato: 'Reel / carrusel', descripcion: 'La pista del minuto siete, resumida sin revelar el cierre. Guarda el expediente para revisarlo completo.', hashtags: '#TrueCrime #Misterio #CanalDemo #Reels', cta: 'Guarda este Reel y comenta qué pista revisarías.', portada: 'Rostro oculto, reloj 07:00 y título corto de alto contraste.', recomendacion: 'Reel principal y carrusel de apoyo con tres láminas de contexto.', seleccion: 'Seleccionada para revisión humana' },
    { key: 'tiktok', plataforma: 'TikTok', formato: 'Video vertical', titulo: 'La pista del minuto 7', descripcion: 'Nadie revisó este detalle hasta el final. Parte 1 del expediente.', hashtags: '#CrimenReal #Misterio #HistoriaReal', gancho: 'Primer plano textual: “El detalle estaba en el minuto 7”.', retencion: 'Cortes cada 4-6 segundos, subtítulos grandes y cierre con pregunta.', recomendacion: 'Priorizar retención y comentarios; no prometer resultados.', seleccion: 'Seleccionada para revisión humana' },
    { key: 'youtube', plataforma: 'YouTube', formato: 'Short', titulo: 'La llamada que no grabó | Canal de prueba', descripcion: 'Short documental sobre una llamada ausente y la pista del minuto siete. Subtítulos en español e inglés.', hashtags: '#Shorts #TrueCrime #Misterio', etiquetas: 'canal de prueba, crimen real, misterio, documental, llamada', metadatos: 'ES: La llamada que no grabó · EN: The call that was never recorded', recomendacion: 'Short 9:16 con SRT ES + EN confirmados antes de programar.', seleccion: 'Seleccionada para revisión humana' },
  ],
};

export const CONTENT_IMPROVEMENTS = [
  { id: 'imp-1', publicacion: 'Reel DEMO: La llamada que no grabó', problema: 'La pregunta principal aparece después de la introducción', evidencia: 'SRT DEMO: primera pregunta en 0:04', segmento: '0:00-0:03', cambio: 'Mover la pregunta verificable al primer segundo y acortar la introducción', prioridad: 'Alta', metrica: 'Retención a 3 s', resultado: 'N/D' },
  { id: 'imp-2', publicacion: 'Reel DEMO: La llamada que no grabó', problema: 'Pausa larga entre frases', evidencia: 'SRT DEMO: hueco de 1,8 s entre subtítulos', segmento: '0:12-0:14', cambio: 'Reducir el silencio en la edición sin alterar el archivo original', prioridad: 'Media', metrica: 'Retención media', resultado: 'N/D' },
  { id: 'imp-3', publicacion: 'Short DEMO: Resumen en 45 segundos', problema: 'Subtítulo EN incompleto', evidencia: 'Validación SRT DEMO: falta una línea EN', segmento: 'N/D · revisar SRT completo', cambio: 'Completar y sincronizar subtítulos ES + EN antes de programar', prioridad: 'Alta', metrica: 'Finalización', resultado: 'N/D' },
  { id: 'imp-4', publicacion: 'Reel DEMO: La pista del minuto siete', problema: 'Portada con texto largo en miniatura', evidencia: 'Metadatos DEMO: título de portada de 9 palabras', segmento: 'N/D · sin análisis visual autorizado', cambio: 'Probar portada con máximo 4 palabras y alto contraste', prioridad: 'Media', metrica: 'Clics en portada', resultado: 'N/D' },
  { id: 'imp-5', publicacion: 'Video DEMO: Diez láminas del caso Demo', problema: 'Comentarios piden más contexto', evidencia: 'Comentarios DEMO: tema repetido “minuto siete”', segmento: 'N/D · comentarios agregados', cambio: 'Añadir una lámina de contexto y responder con una segunda parte', prioridad: 'Media', metrica: 'Comentarios y guardados', resultado: 'N/D' },
  { id: 'imp-6', publicacion: 'Reel DEMO: La llamada que no grabó', problema: 'Volumen e iluminación no verificados', evidencia: 'Sin análisis de audio/video autorizado', segmento: 'N/D · no inventar segundos', cambio: 'Revisar manualmente volumen, iluminación y contraste antes de una versión nueva', prioridad: 'Baja', metrica: 'Finalización', resultado: 'N/D' },
];

export const MULTIMODAL_SOURCES = [
  { fuente: 'Guiones', estado: 'Analizado DEMO', ruta: 'Texto local / metadatos', evidencia: 'Estructura y gancho desde guion DEMO', limite: 'No prueba ritmo visual ni audio' },
  { fuente: 'Subtítulos', estado: 'Analizado DEMO', ruta: 'SRT local', evidencia: 'Tiempos, huecos y cobertura ES + EN', limite: 'No valida pronunciación ni mezcla' },
  { fuente: 'Portadas', estado: 'Metadatos DEMO', ruta: 'Referencia local del navegador', evidencia: 'Texto y contraste declarados en metadatos', limite: 'Sin análisis visual externo autorizado' },
  { fuente: 'Fotogramas', estado: 'No disponible', ruta: 'Bloqueado', evidencia: 'Sin extracción autorizada', limite: 'No inventar observaciones visuales' },
  { fuente: 'Audio', estado: 'No disponible', ruta: 'Bloqueado', evidencia: 'Sin análisis de audio autorizado', limite: 'No inventar volumen, tono ni segundos' },
  { fuente: 'Videos', estado: 'No enviado', ruta: 'Zero Storage', evidencia: 'Solo metadatos y SRT en esta demostración', limite: 'Proveedor externo requiere autorización y revisión de retención' },
  { fuente: 'Métricas', estado: 'Sintéticas DEMO', ruta: 'Datos de demostración', evidencia: 'Series sintéticas coherentes etiquetadas', limite: 'No proceden de cuentas conectadas' },
  { fuente: 'Comentarios', estado: 'Agregados DEMO', ruta: 'Texto agregado', evidencia: 'Temas repetidos sin identificar personas', limite: 'No usar datos personales innecesarios' },
];

export const EDITORIAL_MEMORY = {
  canal: 'Canal de prueba',
  ciclo: ['Analizar contenido', 'Generar propuestas', 'Evaluar', 'Aprobar', 'Publicar', 'Recuperar métricas', 'Detectar patrones', 'Recomendar mejoras', 'Evaluar nuevas publicaciones'],
  estrategias: [
    { fecha: '2026-11-30', estrategia: 'Pregunta inicial verificable', estado: 'En evaluación DEMO', evidencia: 'Retención sintética comparada' },
    { fecha: '2026-12-01', estrategia: 'Subtítulos dinámicos ES + EN', estado: 'En evaluación DEMO', evidencia: 'Guardados sintéticos comparados' },
    { fecha: '2026-12-01', estrategia: 'Foto aislada sin contexto', estado: 'Descartada DEMO', evidencia: 'Menor alcance sintético frente a Reel' },
  ],
  patronesExitosos: ['Gancho narrativo inicial · hipótesis', 'Horario 19:00 · hipótesis'],
  patronesDescartados: ['Foto aislada sin contexto · evidencia insuficiente'],
  rendimientoAgentes: [
    { agente: 'Gemini', tarea: 'Análisis inicial', resultado: 'N/D', evidencia: 'Sin integración real' },
    { agente: 'GPT', tarea: 'Estrategia y SEO', resultado: 'N/D', evidencia: 'Sin integración real' },
    { agente: 'Claude', tarea: 'Calidad narrativa', resultado: 'N/D', evidencia: 'Sin integración real' },
    { agente: 'Muse AI', tarea: 'Evaluación visual', resultado: 'N/D', evidencia: 'Sin integración real' },
  ],
  comparaciones: [
    { elemento: 'Gancho inicial', antes: 'Introducción larga DEMO', despues: 'Pregunta en 0:01 DEMO', resultado: 'N/D hasta experimento' },
    { elemento: 'Subtítulos', antes: 'ES estático DEMO', despues: 'ES + EN dinámico DEMO', resultado: 'N/D hasta experimento' },
    { elemento: 'Portada', antes: 'Texto largo DEMO', despues: 'Texto corto alto contraste DEMO', resultado: 'N/D hasta experimento' },
  ],
};
