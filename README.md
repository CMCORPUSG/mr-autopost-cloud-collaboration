# MR. AUTOPOST CLOUD

[Español](README.md) · [English](README.en.md) · [Tiếng Việt](README.vi.md)

Plataforma multilingüe de automatización editorial y publicación en YouTube, Facebook, Instagram y TikTok.

## Inicio rápido (Windows)
Requisitos: Git, Node.js 22+ y PowerShell. Clona este repositorio privado con tu propia cuenta autorizada. Abre PowerShell en la carpeta clonada:

```powershell
npm ci --ignore-scripts --include=dev
npm test
npm test --prefix web
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/04_iniciar.ps1 -HybridPublish
```
Abre http://127.0.0.1:4173/ y selecciona ES, EN o VI en la cabecera. Para detener el sistema, ejecuta `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/06_detener.ps1`.

## Primer uso
- Conecta tus propias cuentas desde Redes sociales e Inteligencias artificiales. Configura los proveedores según sus permisos y condiciones; una suscripción de chat no implica acceso API.
- Carga MP4, portada y SRT asociados; el guion es opcional. El reconocimiento prioriza texto válido antes del audio y los fotogramas.
- Revisa la propuesta editorial: YouTube Research → Gemini → Muse → GPT → Claude. Gemini es el coordinador principal.
- Prueba una pieza en Laboratorio, valida sin publicar y autoriza únicamente un destino de prueba propio. Comprueba el ID remoto y los metadatos en la plataforma.
- En Cronograma, selecciona el día, revisa las horas propuestas y aprueba el lote. La zona horaria es independiente del idioma.

## Colaboración y estado
La copia inicia sin cuentas del propietario. No elimines `.mr-collaborator-isolated` ni compartas `.runtime`, credenciales, cookies, sesiones, archivos multimedia o `.env` reales. No agregues secretos a GitHub Actions. Trabaja en una rama y presenta cambios mediante Pull Request; no fusiones sin revisión. Usa únicamente cuentas de prueba propias y mecanismos autorizados por cada plataforma.

La auditoría de la versión inicial reportó 378 pruebas aprobadas, 0 fallidas y 3 omitidas. Las publicaciones integrales reales y el inicio de sesión con cuentas nuevas requieren pruebas de aceptación. No se garantiza la disponibilidad de todas las operaciones de cada plataforma. Los futuros bots deberán ser adaptadores aislados con autorización, progreso, reintentos limitados, prevención de duplicados y verificación remota; no deben eludir controles de seguridad.

## Referencias técnicas
[Arquitectura](docs/ARCHITECTURE.md) · [Capacidades](docs/CAPABILITIES.md) · [Contratos](contracts/) · [Diseño](DESIGN.md)

Los manuales ilustrados completos se prepararán tras la validación operativa.
