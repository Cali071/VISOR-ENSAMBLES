# Visor de Ensambles

Visor web de ensambles STEP (exportados desde SolidWorks), pensado para tablet y celular.
Todo corre en el navegador: el archivo nunca sale del dispositivo. Se instala como app (PWA)
y, una vez abierta con internet, funciona sin conexión.

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html` | La aplicación completa (HTML + CSS + JS). |
| `lector.js` | Web Worker que lee STEP/IGES/BREP con OpenCascade sin trabar la pantalla. |
| `occt-import-js.js` / `.wasm` | Lector de OpenCascade en WebAssembly (npm `occt-import-js` 0.0.23, ~7 MB). |
| `vendor/` | three.js r128, OrbitControls y las fuentes (Barlow, JetBrains Mono), locales para andar sin internet. |
| `manifest.webmanifest`, `icons/` | Datos e íconos para instalar la app (pantalla completa, orientación libre). |
| `sw.js` | Service worker: guarda la app en el dispositivo para usarla sin conexión. |
| `ejemplo/as1.stp` | Ensamble de ejemplo que se carga al abrir. |
| `tools/servidor.mjs` | Servidor local de prueba (no hace falta subirlo). |
| `license.*.txt`, `vendor/fonts/OFL-*.txt` | Licencias de OpenCascade, occt-import-js (LGPL) y las fuentes (OFL). |

## Funciones

- Abrir `.step` / `.stp` (también `.iges` y `.brep`).
- Rotar, zoom y desplazar con los dedos; vistas ISO, frente, superior y lateral.
- Árbol del ensamble: mostrar/ocultar piezas y subensambles.
- Tocar una pieza: nombre, medidas, encuadrar, aislar, ocultar, cambiar color.
- **Guardar** archivos en el dispositivo (IndexedDB, comprimidos). La pestaña **Archivos** los lista
  para abrir o borrar (borrar pide un segundo toque) y muestra el espacio usado. Los colores que
  cambies en un archivo guardado se guardan solos.
- Se pide almacenamiento persistente para que el navegador no borre los archivos. Chrome lo concede
  sobre todo cuando la app está instalada en la pantalla principal; el medidor dice “protegido” cuando está concedido.
- Diseño: en tablet horizontal el árbol/archivos y la ficha de la pieza van en un panel fijo a la derecha;
  en vertical, en una franja abajo. En el celular siguen siendo hojas que suben desde abajo.

Los archivos guardados quedan **solo en ese dispositivo y ese navegador**. Si se desinstala la app o se
borran los datos del sitio en Chrome, se pierden (el STEP original sigue estando donde lo tengas).

## Probar en la PC

```
node tools/servidor.mjs 8000
```

y abrir http://localhost:8000 (el worker y el .wasm no cargan con `file://`).

## Publicar (GitHub Pages, gratis, HTTPS)

1. Entrá a https://github.com con tu cuenta (o creá una) y tocá **New repository**.
   Nombre: `visor-ensambles`, visibilidad **Public** (Pages gratis requiere repositorio público;
   ojo que el ejemplo `as1.stp` queda visible para cualquiera — los archivos que guardes en la tablet no se suben nunca).
2. En el repositorio vacío: **uploading an existing file** → arrastrá **el contenido** de esta carpeta
   (no la carpeta en sí: `index.html` tiene que quedar en la raíz) → **Commit changes**.
   La carpeta `tools/` no hace falta.
3. **Settings → Pages → Build and deployment → Source: Deploy from a branch**, rama `main`, carpeta `/ (root)` → **Save**.
4. En uno o dos minutos aparece arriba el link: `https://TU-USUARIO.github.io/visor-ensambles/`.
5. Comprobá que el lector se sirve bien (tiene que decir `application/wasm`):
   `curl -I https://TU-USUARIO.github.io/visor-ensambles/occt-import-js.wasm`

### Actualizar la app ya publicada

Subí los archivos cambiados y **cambiá `VERSION` en `sw.js`** (por ejemplo `visor-v2`). La tablet baja la
versión nueva la próxima vez que abra la app con internet y la usa a partir de la apertura siguiente.

## Instalar en la tablet (Chrome en Android)

1. Abrí el link en **Chrome** y esperá a que cargue el ensamble de ejemplo (la primera vez baja ~8 MB).
2. Menú **⋮** → **Agregar a la pantalla principal** (o **Instalar app**) → **Instalar**.
3. Abrila desde el ícono: se ve a pantalla completa y anda sin internet.
