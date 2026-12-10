# MR. AUTOPOST CLOUD

[Español](README.md) · [English](README.en.md) · [Tiếng Việt](README.vi.md)

Plataforma multilingüe de automatización editorial y publicación en YouTube, Facebook, Instagram y TikTok.

## Una petición personal de colaboración

Hola, amigo. Muchas gracias por tomarte el tiempo de revisar este proyecto. Me hace mucha ilusión terminarlo, pero también me ha costado bastante llegar hasta aquí. He dedicado muchas horas a desarrollar, probar y corregir el sistema, y todavía hay operaciones que no consigo automatizar por completo. Te pido humildemente tu ayuda, especialmente por tu experiencia creando bots y automatizaciones. No espero que resuelvas todo de golpe; cualquier orientación, revisión o mejora que puedas aportar será de gran valor para mí.

### Lo que quiero conseguir

Mi objetivo es cargar una sola vez los archivos originales y dejar que el sistema prepare y programe las publicaciones de todas las redes. Un lote habitual contiene 7–8 videos cortos, sus portadas y subtítulos en español e inglés, un carrusel de 10 imágenes y un video elaborado con esas imágenes. El guion es opcional. Las IA deben investigar, generar títulos, descripciones, hashtags y etiquetas SEO, y adaptar cada propuesta a su plataforma. Después quiero elegir solamente el día, revisar y autorizar el lote, y que el Cronograma determine los horarios y supervise el envío sin repetir publicaciones.

### En qué agradecería tu ayuda

- Revisar el código y ejecutar las pruebas desde una instalación limpia; comprobar conexiones propias de IA y de las cuatro redes.
- Probar el flujo completo de carga, reconocimiento (guion/SRT primero), generación editorial y publicación; verificar también los tres idiomas.
- YouTube: comprobar títulos, descripciones, etiquetas SEO, listas de reproducción, portadas cuando sean compatibles, declaraciones correctas, pistas SRT ES/EN y programación. La subida privada básica ya se comprobó en una versión anterior, pero los metadatos completos aún requieren validación.
- Facebook: revisar videos/Reels y publicaciones de varias imágenes, etiquetas, portadas y subtítulos cuando estén disponibles. Instagram: Reels y carruseles, descripciones, portadas y programación. TikTok: videos, carruseles, música autorizada y opciones de publicación compatibles.
- Diseñar bots o adaptadores modulares para las operaciones repetitivas permitidas que no estén cubiertas por las API oficiales, sin eludir restricciones, permisos ni mecanismos de seguridad.
- Mejorar la estabilidad: evitar procesos que se queden cargando, registrar el progreso, recuperar errores sin duplicar envíos y confirmar los resultados reales de cada plataforma. Probar la programación masiva completa.

Quisiera que primero conozcas el sistema y luego podamos decidir juntos qué conviene corregir y automatizar. No necesitas usar mis cuentas ni mis credenciales: el código se entrega separado de mis datos y cada prueba debe realizarse con cuentas propias autorizadas. Si una plataforma no permite alguna operación, agradeceré que me expliques la limitación y las alternativas legítimas.

Sé que es un proyecto ambicioso. Aprecio sinceramente tu tiempo, paciencia y experiencia. Muchas gracias por ayudarme a avanzar.

## Documentación completa para colaborar

Además de publicar, el cerebro debe analizar métricas propias y externas, comparar nichos y outliers, aprender por proyecto y mejorar títulos, portadas, hashtags y horarios a partir de resultados. Gemini es coordinador preferente; el sistema puede continuar con cualquiera de las IA disponibles si tiene las capacidades necesarias. Los bots ejecutan las operaciones autorizadas, no sustituyen la investigación editorial.

[Guía en español (Markdown)](docs/collaboration/GUIA_ES.md) · [Word](docs/collaboration/GUIA_ES.docx)

[English guide](docs/collaboration/GUIDE_EN.md) · [Word](docs/collaboration/GUIDE_EN.docx)

[Hướng dẫn tiếng Việt](docs/collaboration/HUONG_DAN_VI.md) · [Word](docs/collaboration/HUONG_DAN_VI.docx)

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
