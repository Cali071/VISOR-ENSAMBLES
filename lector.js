// Worker: lee STEP / IGES / BREP con OpenCascade (occt-import-js) sin trabar la pantalla.
importScripts('occt-import-js.js');

let occtPromise = null;
function getOcct() {
  if (!occtPromise) {
    occtPromise = occtimportjs({ locateFile: (p) => p });
  }
  return occtPromise;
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
    postMessage({ id, stage: 'done', result });
  } catch (err) {
    postMessage({ id, stage: 'error', message: String(err && err.message || err) });
  }
};

// Precalentar: descarga y compila el lector apenas arranca el worker.
getOcct().then(() => postMessage({ stage: 'ready' })).catch((e) => postMessage({ stage: 'error', message: String(e) }));
