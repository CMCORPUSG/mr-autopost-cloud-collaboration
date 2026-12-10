// Validador de SRT en memoria. Recibe el texto, devuelve solo incidencias: el contenido no se conserva (Zero Storage).
import { SRT_MAX_BYTES } from './recognizer.js';
const TC = /^(\d{1,3}):([0-5]\d):([0-5]\d)[,.](\d{3})\s+-->\s+(\d{1,3}):([0-5]\d):([0-5]\d)[,.](\d{3})(\s.*)?$/;
const ms = (h, m, s, x) => ((+h * 60 + +m) * 60 + +s) * 1000 + +x;
const MAX_ISSUES = 20;

/** @returns {{ok:boolean, cues:number, issues:{nivel:string,codigo:string,mensaje:string}[]}} */
export function validateSrt(text, { durationMs } = {}) {
  const issues = [];
  let hasError=false;
  const add = (nivel, codigo, mensaje) => { if(nivel==='error')hasError=true; if (issues.length < MAX_ISSUES) issues.push({ nivel, codigo, mensaje }); else if(nivel==='error'&&!issues.some(i=>i.nivel==='error'))issues[MAX_ISSUES-1]={nivel,codigo,mensaje}; };
  if (typeof text !== 'string' || !text.trim()) return { ok: false, cues: 0, issues: [{ nivel: 'error', codigo: 'VACIO', mensaje: 'El SRT está vacío.' }] };
  if (new TextEncoder().encode(text).length > SRT_MAX_BYTES) add('error', 'GRANDE', 'Supera 200 KB.');
  if (text.includes('�')) add('error', 'CODIFICACION', 'Contiene caracteres inválidos: guarda el SRT en UTF-8.');
  if (text.charCodeAt(0) === 0xFEFF) { text = text.slice(1); add('aviso', 'BOM', 'Tiene BOM UTF-8; se recomienda quitarlo.'); }
  const blocks = text.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/);
  let prevEnd = -1, prevIdx = 0, cues = 0;
  blocks.forEach((b, i) => {
    const lines = b.split('\n');
    const tcLine = /^\d+$/.test(lines[0].trim()) ? 1 : 0; // algunos SRT omiten el índice
    const idx = tcLine ? Number(lines[0]) : null;
    if (tcLine && idx !== prevIdx + 1) add('aviso', 'INDICE', `Bloque ${i + 1}: índice ${idx} no es consecutivo.`);
    prevIdx = idx ?? prevIdx + 1;
    const m = TC.exec((lines[tcLine] ?? '').trim());
    if (!m) { add('error', 'TIEMPO', `Bloque ${i + 1}: línea de tiempo inválida.`); return; }
    const a = ms(m[1], m[2], m[3], m[4]), z = ms(m[5], m[6], m[7], m[8]);
    cues++;
    if (z <= a) add('error', 'DURACION', `Bloque ${i + 1}: el fin no es posterior al inicio.`);
    if (a < prevEnd) add('aviso', 'SOLAPE', `Bloque ${i + 1}: se solapa con el anterior.`);
    if (durationMs && z > durationMs) add('error', 'FUERA_DE_VIDEO', `Bloque ${i + 1}: termina después de la duración del video.`);
    if (!lines.slice(tcLine + 1).join('').trim()) add('aviso', 'SIN_TEXTO', `Bloque ${i + 1}: sin texto.`);
    prevEnd = Math.max(prevEnd, z);
  });
  return { ok: !hasError, cues, issues };
}
