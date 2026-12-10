import { t } from './i18n/index.js';
// Códigos de error del backend (DomainError.code de Codex, feature/core a86caa5) → mensaje para la persona usuaria.
// La UI traduce por código, nunca muestra el texto técnico del servidor. Los códigos "internos" no se muestran: caen en GENERICO.
export const MENSAJES = {
  APPROVAL_REQUIRED: 'Falta la aprobación editorial del lote.',
  CONSENT_REQUIRED: 'Confirma que apruebas el lote y que las cuentas de destino son correctas.',
  PAUSED: 'Las publicaciones están en pausa (global o de este canal).',
  OAUTH_NOT_READY: 'La cuenta de destino no está conectada o su autorización no es válida. Reconéctala en Redes sociales.',
  ACCOUNT_NOT_VERIFIED: 'No se pudo verificar que la cuenta de destino sea la correcta. Reconéctala.',
  DESTINATION_MISMATCH: 'La cuenta de destino no corresponde a este canal. No se publicó nada.',
  FORBIDDEN: 'No tienes permiso para esta acción en este canal.',
  CAPABILITY_DISABLED: 'Esta acción aún no está habilitada para esta red (falta verificarla). Usa el paso manual.',
  CAPABILITY_UNVERIFIED: 'Esta acción no tiene versión de API y fecha de verificación registradas. Usa el paso manual.',
  UNSUPPORTED_TARGET: 'Esta combinación de red y formato no está soportada.',
  REMOTE_SCHEDULING_UNSUPPORTED: 'Esta red no permite programar con fecha futura por API. Se gestionará con una tarea propia o manualmente.',
  MANUAL_TRANSFER_REQUIRED: 'Este contenido debe subirse a mano en la herramienta oficial (la API exigiría guardar el archivo).',
  CAPTIONS_REQUIRED: 'Faltan los subtítulos SRT en español e inglés confirmados.',
  TRANSFER_REQUIRED: 'El archivo todavía no se ha transferido a la plataforma.',
  TRANSFER_EVIDENCE_REQUIRED: 'La plataforma aún no confirmó la transferencia.',
  SCHEDULE_EVIDENCE_REQUIRED: 'La plataforma aún no confirmó la programación; no se marca como programado.',
  PUBLISH_EVIDENCE_REQUIRED: 'La plataforma aún no confirmó la publicación.',
  REMOTE_EVIDENCE_REQUIRED: 'Falta confirmación oficial de la plataforma.',
  INVALID_REMOTE_EVIDENCE: 'La confirmación de la plataforma no es válida. Se revisará antes de continuar.',
  REMOTE_ID_MISMATCH: 'La plataforma devolvió otra publicación distinta. Requiere revisión manual.',
  RECONCILIATION_REQUIRED: 'Se debe comprobar en la plataforma si ya se publicó antes de reintentar (evita duplicados).',
  INVALID_SCHEDULE: 'La fecha de programación no es válida o ya pasó.',
  INSTAGRAM_CONTAINER_WINDOW: 'La hora de publicación queda fuera de la ventana segura del contenedor de Instagram (máx. 20 h desde que se sube).',
  CONTAINER_NOT_READY: 'El contenedor de Instagram aún no está listo (FINISHED).',
  INVALID_DIGEST: 'No se pudo calcular la huella (SHA-256) del archivo.',
  INVALID_TRANSITION: 'Ese cambio de estado no está permitido.',
  AI_DISABLED: 'La IA no está habilitada (falta autorización o presupuesto). Se usa el motor sin IA.',
  JOB_NOT_DUE: 'El trabajo todavía no toca ejecutarse.',
  LEASE_NOT_EXPIRED: 'Otro proceso está trabajando en esto. Espera un momento.',
  GENERICO: 'Ocurrió un error inesperado. No se publicó nada; inténtalo de nuevo o avisa al integrador.',
  // Códigos del servidor de simulación (src/integration/simulation-service.js y simulation-http.js)
  INVALID_REQUEST: 'El servidor rechazó la solicitud por no cumplir el formato esperado.',
  INVALID_CAROUSEL: 'El carrusel necesita exactamente diez imágenes ordenadas y su huella no coincidió.',
  INVALID_CHUNK: 'El trozo declarado excede los límites de la transferencia.',
  OFFSET_MISMATCH: 'La transferencia debe reanudarse desde el último offset confirmado.',
  NOT_FOUND: 'No se encontró la publicación o la sesión de transferencia.',
  NO_ACCOUNT_CONFIGURED: 'Este canal no tiene una cuenta de destino configurada para esta red.',
  MANUAL_OFFICIAL: 'Paso manual oficial (Meta Business Suite): la API exigiría una URL pública y se perdería Zero Storage.',
  DEMO_SESSION_REQUIRED: 'La sesión de demostración caducó. Recarga la página.',
  CSRF_OR_METHOD: 'La solicitud fue rechazada por seguridad (sesión o CSRF). Recarga la página.',
  SERVER_MODE_UNEXPECTED: 'El servidor no está en modo simulación; no se envió nada.',
  WORKFLOW_CONNECTIONS_REQUIRED: 'Falta una red social verificada, un modelo de IA probado o la conexión de algún destino seleccionado.',
  AI_BUSY: 'La IA ya está procesando otra solicitud; espera a que termine.',
  AI_MODEL_TEST_REQUIRED: 'Primero prueba un modelo en Inteligencias artificiales.',
  AI_BATCH_APPROVAL_REQUIRED: 'Falta la autorización de uso de IA para este lote.',
  INVALID_AI_BATCH: 'El lote enviado a la IA no cumple el formato permitido.',
  OWNER_AUTH_REQUIRED: 'La clave del propietario no es válida o falta.',
  DESTINATION_NOT_AUTHORIZED: 'El servidor no autoriza esa cuenta para esta marca.',
  DESTINATION_AMBIGUOUS: 'La misma cuenta está en más de una marca; sepárala antes de publicar.',
  BRAND_NOT_FOUND: 'No se encontró la marca activa en el servidor.',
  PUBLISH_PAYLOAD_INVALID: 'El motor rechazó los datos de una publicación.',
  SCHEDULE_OUT_OF_RANGE: 'La hora debe estar entre 15 minutos y 180 días en el futuro.',
  TRANSFER_UNCERTAIN: 'No se sabe si YouTube recibió el video: revisa el estado antes de repetir.',
  TRANSFER_DIGEST_MISMATCH: 'El archivo enviado no coincide con el aprobado.',
  CAPTIONS_NOT_VERIFIED: 'YouTube todavía no confirmó los subtítulos.',
  AI_BUDGET_REQUIRED: 'Falta presupuesto o consentimiento para usar la IA.',
  INVALID_AI_BUDGET: 'El presupuesto de IA indicado no es válido.',
  // Locales de la UI
  INPUT_ERRORS: 'Corrige los errores de la carpeta para continuar.',
};
// Códigos que pertenecen al servidor y nunca deben llegar a la pantalla con su detalle técnico.
export const INTERNOS = ['INVALID_SECRET', 'INVALID_KEY', 'INVALID_ENVELOPE', 'INVALID_CONTEXT', 'INVALID_ADAPTER', 'INVALID_IDEMPOTENCY_INPUT', 'INVALID_JOB_STATE', 'INVALID_LEASE', 'INVALID_DATE', 'WEAK_PASSWORD'];
export const mensajeDe = (codigo, lang) => {
  if (typeof codigo === 'string' && Object.hasOwn(MENSAJES, codigo)) {
    return t(`errors.${codigo}`, undefined, lang);
  }
  return t('errors.GENERICO', undefined, lang);
}; // hasOwn: '__proto__' no es un código
