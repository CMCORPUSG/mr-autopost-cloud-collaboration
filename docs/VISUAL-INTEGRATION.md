# Integración visual — GPT
Base: PR #9, commit 452577991c2295b81f41d1de9b9dfc5fc8e5a84f. Muse: PR #5, commit 359185f61da806a21a943baa49b9fbf4a7b1b93a.

- Una sola aplicación: npm run serve:simulation. Se conserva el cliente HTTP, contratos y controles de Claude/Codex.
- Se reutilizan los SVG originales de Muse, favicon, logos claro/oscuro, paleta, ilustración, cabecera, tarjetas y dashboard con gráfico DEMO. Los 13 apartados heredan el tema. Se limita el servidor a cinco SVG explícitos.
- Las estadísticas ficticias se identifican como DEMO, los estados proceden de la simulación. No se incorpora un login ficticio adicional ni se añaden integraciones de red o gastos.
- Nuevas pruebas de identidad visual y entrega HTTP de recursos. El CI existente debe ejecutar todo con MySQL y cero omisiones.
- Pendiente: validar diseño en navegador a 375/768/1280/1920, accesibilidad WCAG, multimedia real en memoria y componentes avanzados de calendario, previsualización por todas las redes y centro IA con contratos definitivos. No habilitar APIs ni OAuth real. El ledger IA y scrypt siguen pendientes.
- No fusionar main ni desplegar sin autorización.
