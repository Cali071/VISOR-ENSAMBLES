# Visor de Ensambles

Visor web de ensambles STEP (exportados desde SolidWorks), pensado para tablet y celular.
Todo corre en el navegador: el archivo nunca sale del dispositivo. Se instala como app (PWA)
y, una vez abierta con internet, funciona sin conexión.

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html` | La aplicación completa (HTML + CSS + JS). |
| `lector.js` | Web Worker que lee STEP/IGES/BREP con OpenCascade sin trabar la pantalla. |
| `partir.js` | Web Worker que divide un STEP de ensamble grande en un STEP por pieza (ver “Ensambles grandes”). |
| `occt-import-js.js` / `.wasm` | Lector de OpenCascade en WebAssembly (npm `occt-import-js` 0.0.23, ~7 MB). |
| `vendor/` | three.js r128, OrbitControls y las fuentes (Barlow, JetBrains Mono), locales para andar sin internet. |
| `manifest.webmanifest`, `icons/` | Datos e íconos para instalar la app (pantalla completa, orientación libre). |
| `sw.js` | Service worker: guarda la app en el dispositivo para usarla sin conexión. |
| `tools/servidor.mjs` | Servidor local de prueba (no hace falta subirlo). |
| `license.*.txt`, `vendor/fonts/OFL-*.txt` | Licencias de OpenCascade, occt-import-js (LGPL) y las fuentes (OFL). |

## Funciones

- Abrir `.step` / `.stp` (también `.iges` y `.brep`).
- Rotar, zoom y desplazar con los dedos; vistas ISO, frente, superior y lateral.
- Árbol del ensamble: mostrar/ocultar piezas y subensambles (las ramas se arman al desplegarlas).
- **Medir** (botón de la barra de abajo). Cada toque marca un **Punto** o un **Eje**, y se pueden combinar:
  - Punto–punto: distancia y ΔX ΔY ΔZ. El punto se pega a la esquina más cercana si tocás cerca de una.
  - Eje–eje: tocando la pared de dos agujeros o ejes, distancia entre ejes paralelos; si no son
    paralelos, distancia mínima y ángulo. Muestra el Ø de cada uno.
  - Punto–eje: distancia perpendicular del punto al eje.
  - El eje se calcula con la cara cilíndrica tocada (dirección por las normales y centro/Ø por ajuste de
    círculo sobre los vértices de la triangulación, que están sobre la superficie real), así que no depende
    de dónde toques la pared. Una cara plana, cónica o esférica en modo Eje se rechaza con un aviso.
- Tocar una pieza: nombre, medidas, encuadrar, aislar, ocultar, cambiar color.
  **Aislar** deja sola la pieza; para volver hay un botón **Salir de aislar** arriba de la vista (o
  **Volver** en la ficha), que devuelve exactamente lo que se veía antes y la misma vista de cámara.
  **Ver todo** también sale del modo aislado, pero muestra todas las piezas.
- **Guardar** archivos en el dispositivo (IndexedDB, comprimidos). Junto con el STEP se guarda la
  geometría ya triangulada: reabrir un archivo guardado no vuelve a pasar por OpenCascade y tarda
  milisegundos en vez de segundos (misma geometría, misma calidad). La pestaña **Archivos** los lista
  para abrir o borrar (borrar pide un segundo toque) y muestra el espacio usado. Los colores que
  cambies en un archivo guardado se guardan solos.
- Se pide almacenamiento persistente para que el navegador no borre los archivos. Chrome lo concede
  sobre todo cuando la app está instalada en la pantalla principal; el medidor dice “protegido” cuando está concedido.
- Al abrir la app no se carga ningún ensamble: el lector se descarga/compila en segundo plano y la
  pantalla de inicio ofrece abrir un STEP o los archivos guardados.
- Rendimiento: el lector entrega la geometría en arrays tipados transferidos sin copiar (menos memoria
  y menos espera en ensambles grandes), índices de 16 bits cuando alcanza, y solo se dibuja cuando algo cambia.
- **Ensambles grandes** (STEP de más de 4 MB): se leen pieza por pieza. OpenCascade en el navegador
  tiene como máximo 2 GB de memoria y un ensamble general leído de una vez los supera (las piezas
  salían vacías). `partir.js` separa cada pieza distinta en un STEP chico con sus colores, se leen de a
  una (las repetidas una sola vez) y se ubican con las posiciones del ensamble.
  Se leen **varias piezas a la vez** (OpenCascade usa un solo núcleo por lector): las pesadas
  (STEP de pieza de más de 8 MB, ~500 MB de memoria cada una) de a una, y las demás en paralelo en otro
  lector. Con 4 GB de RAM (la tablet) son 2 lectores; con 8 GB o más, 3 (y dos pesadas a la vez).
  Ejemplo: un STEP de 83 MB con 517 sólidos tarda ~83 s con un lector, ~44 s con 2 y ~32 s con 3 (PC).
  Si una pieza igual tarda más de 2,5 min se saltea, se avisa y queda marcada “no se pudo leer” en el árbol.
- **Roscas modeladas simplificadas** (en cualquier STEP): una rosca modelada llega como superficies
  B-spline de miles de puntos que OpenCascade tarda minutos en triangular (un perno M48 de 350 mm:
  9 min). `partir.js` las reconoce antes de leer (superficies grandes alrededor de un eje de la pieza
  que dan la vuelta completa y cuyo radio varía con el ángulo, como una hélice), las saca del STEP y
  la app dibuja en su lugar un cilindro con el **diámetro mayor**: macizo si es exterior (perno,
  espárrago), solo la pared si es interior (tuerca, agujero roscado). El Ø se ajusta al cilindro o
  círculo de la pieza con ese eje (vástago, cresta) y el largo a los bordes reales de la rosca.
  Se puede medir con **Medir → Eje** (da el Ø nominal, p. ej. 48,00). El perno pasa de 9 min a ~1 s.
  Algunas roscas no vienen como hélice sino como **anillos** (muchas caras cónicas de 60° apiladas, típico
  de niples y roscas gas): también se reconocen (≥6 anillos de flanco sobre un mismo eje, paso chico
  respecto del radio) y se tapan con un cilindro: Ø mayor si es exterior, Ø menor (un hueco) si es interior
  (tuercas). Esas caras sí se leen, así que esa pieza no se acelera, pero la rosca deja de verse.
  El cilindro se dibuja 0,3 % más grande (o más chico, si es interior) que la rosca para que no
  “titilen” las crestas a través de él; al medir da el Ø exacto.
- Diseño: en tablet horizontal el árbol/archivos y la ficha de la pieza van en un panel fijo a la derecha;
  en vertical, en una franja abajo. En el celular siguen siendo hojas que suben desde abajo.

Los archivos guardados quedan **solo en ese dispositivo y ese navegador**. Si se desinstala la app o se
borran los datos del sitio en Chrome, se pierden (el STEP original sigue estando donde lo tengas).

## Probar en la PC

```
node tools/servidor.mjs 8000
```

y abrir http://localhost:8000 (el worker y el .wasm no cargan con `file://`).
Con `?prueba` al final de la dirección se expone `window.__visor` para pruebas automáticas.

## Publicar (GitHub Pages, gratis, HTTPS)

1. Entrá a https://github.com con tu cuenta (o creá una) y tocá **New repository**.
   Nombre: `visor-ensambles`, visibilidad **Public** (Pages gratis requiere repositorio público;
   los archivos que guardes en la tablet no se suben nunca).
2. En el repositorio vacío: **uploading an existing file** → arrastrá **el contenido** de esta carpeta
   (no la carpeta en sí: `index.html` tiene que quedar en la raíz) → **Commit changes**.
   La carpeta `tools/` no hace falta.
3. **Settings → Pages → Build and deployment → Source: Deploy from a branch**, rama `main`, carpeta `/ (root)` → **Save**.
4. En uno o dos minutos aparece arriba el link: `https://TU-USUARIO.github.io/visor-ensambles/`.
5. Comprobá que el lector se sirve bien (tiene que decir `application/wasm`):
   `curl -I https://TU-USUARIO.github.io/visor-ensambles/occt-import-js.wasm`

### Actualizar la app ya publicada

Subí los archivos cambiados y **cambiá `VERSION` en `sw.js`** (hoy es `visor-v5`; la próxima, `visor-v6`). La tablet baja la
versión nueva la próxima vez que abra la app con internet y la usa a partir de la apertura siguiente.

## Instalar en la tablet (Chrome en Android)

1. Abrí el link en **Chrome** con Wi-Fi y esperá unos segundos (la primera vez baja ~8 MB).
2. Menú **⋮** → **Agregar a la pantalla principal** (o **Instalar app**) → **Instalar**.
3. Abrila desde el ícono: se ve a pantalla completa y anda sin internet.
