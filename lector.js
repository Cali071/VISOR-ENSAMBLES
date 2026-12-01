// Worker: lee STEP / IGES / BREP con OpenCascade (occt-import-js) sin trabar la pantalla.
importScripts('occt-import-js.js');

let occtPromise = null;
function getOcct() {
  if (!occtPromise) {
    occtPromise = occtimportjs({ locateFile: (p) => p });
  }
  return occtPromise;
}

// El lector devuelve listas comunes de JavaScript. Se pasan a arrays tipados (la mitad de memoria
// o menos) y se transfieren a la página sin copiarlas. La geometría es exactamente la misma.
function toTyped(result) {
  const transfer = [];
  for (const m of result.meshes) {
    const pos = Float32Array.from(m.attributes.position.array);
    m.attributes.position.array = pos; transfer.push(pos.buffer);
    if (m.attributes.normal) {
      const nor = Float32Array.from(m.attributes.normal.array);
      m.attributes.normal.array = nor; transfer.push(nor.buffer);
    }
    const I = pos.length / 3 > 65535 ? Uint32Array : Uint16Array;
    const idx = I.from(m.index.array);
    m.index.array = idx; transfer.push(idx.buffer);
  }
  return transfer;
}

onmessage = async (ev) => {
  const { id, format, buffer } = ev.data;
  try {
    const occt = await getOcct();
    postMessage({ id, stage: 'parsing' });
    const params = {
      linearUnit: 'millimeter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: 0.001,
      angularDeflection: 0.5
    };
    const result = occt.ReadFile(format, new Uint8Array(buffer), params);
    const transfer = result && result.success && result.meshes ? toTyped(result) : [];
    postMessage({ id, stage: 'done', result }, transfer);
  } catch (err) {
    postMessage({ id, stage: 'error', message: String(err && err.message || err) });
  }
};

// Precalentar: descarga y compila el lector apenas arranca el worker.
getOcct().then(() => postMessage({ stage: 'ready' })).catch((e) => postMessage({ stage: 'error', message: String(e) }));
