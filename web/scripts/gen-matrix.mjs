// Genera docs/meta/capabilities-matrix.md y permissions-matrix.md desde web/src/capabilities.js (fuente única).
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { CAPABILITIES, PERMISSIONS, ESTADOS } from '../src/capabilities.js';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'meta');
mkdirSync(out, { recursive: true });
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const head = (t) => `<!-- GENERADO por web/scripts/gen-matrix.mjs desde web/src/capabilities.js. No editar a mano. -->\n# ${t}\n\nFuentes oficiales de Meta leídas el 2026-12-01 (Graph API v27.0). Estados: Compatible / Condicionado / No compatible / Pendiente de prueba. Nada aquí se ha probado contra una cuenta real. Revalidar antes de implementar.\n\n`;

let md = head('Matriz de capacidades oficiales — Facebook e Instagram');
const resumen = Object.keys(ESTADOS).map((k) => `${ESTADOS[k]}: ${CAPABILITIES.filter((c) => c.estado === k).length}`).join(' · ');
md += `**Resumen:** ${resumen}\n\n`;
for (const p of ['Facebook', 'Instagram']) {
  for (const f of [...new Set(CAPABILITIES.filter((c) => c.plataforma === p).map((c) => c.formato))]) {
    md += `## ${p} — ${f}\n\n| Campo | Estado | Nota | Fuente |\n|---|---|---|---|\n`;
    for (const c of CAPABILITIES.filter((x) => x.plataforma === p && x.formato === f)) md += `| ${cell(c.campo)} | ${ESTADOS[c.estado]} | ${cell(c.nota)} | [doc](${c.fuente}) |\n`;
    md += '\n';
  }
}
writeFileSync(join(out, 'capabilities-matrix.md'), md);

let pm = head('Matriz de permisos y autorizaciones');
pm += '| Plataforma | Permiso / requisito | Uso | Nivel de acceso | Fuente |\n|---|---|---|---|---|\n';
for (const p of PERMISSIONS) pm += `| ${p.plataforma} | ${cell(p.permiso)} | ${cell(p.uso)} | ${cell(p.nivel)} | [doc](${p.fuente}) |\n`;
pm += '\nPendiente de confirmar con el propietario: tipo de inicio de sesión de Instagram (Facebook Login vs Instagram Login), nivel Advanced/App Review y verificación de empresa.\n';
writeFileSync(join(out, 'permissions-matrix.md'), pm);
console.log('docs/meta actualizado:', CAPABILITIES.length, 'capacidades,', PERMISSIONS.length, 'permisos');
