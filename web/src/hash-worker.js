// Web Worker de hash: calcula el SHA-256 de un File grande fuera del hilo principal. Solo recibe una referencia File
// (no copia bytes), lee por trozos y devuelve el digest. Si el Worker no está disponible, la app usa digestFile en el hilo principal.
import { digestFile } from './manifest.js';

self.onmessage = async (e) => {
  try {
    const digest = await digestFile(e.data.file, { chunkSize: e.data.chunkSize, onProgress: (done, total) => self.postMessage({ progress: [done, total] }) });
    self.postMessage({ digest });
  } catch (err) { self.postMessage({ error: String(err?.name ?? 'Error') }); }
};
