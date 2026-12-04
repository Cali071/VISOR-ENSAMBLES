// Web Worker: divide un STEP de ensamble en un STEP chico por cada pieza distinta, más el árbol
// del ensamble con la posición de cada instancia. Así OpenCascade lee las piezas de a una
// (cada pieza repetida una sola vez) y nunca tiene el ensamble entero en memoria: un ensamble
// que leído de una vez pasa los 2 GB del lector se lee pieza por pieza con unos cientos de MB.
// Si el archivo no tiene estructura de ensamble que se entienda, responde { ok:false } y la app
// lo lee entero como siempre.

onmessage = (ev) => {
  const buffer = ev.data.buffer;
  let r;
  try { r = partir(buffer, ev.data.minSize || 0); } catch (e) { r = { ok: false, motivo: String((e && e.message) || e) }; }
  // si no se pudo dividir, el archivo vuelve entero para leerlo como siempre
  if (r.ok) {
    const tr = [];
    for (const p of r.parts) tr.push(p.bytes.buffer);
    postMessage(r, tr);
  }
  else { r.buffer = buffer; postMessage(r, [buffer]); }
};

function partir(buffer, minSize) {
  const u8 = new Uint8Array(buffer);
  // latin1: un carácter por byte, así los textos se copian a los archivos chicos sin cambiar nada
  const txt = new TextDecoder('latin1').decode(u8);
  const iData = txt.search(/\bDATA\s*;/);
  if (iData < 0) return { ok: false, motivo: 'sin DATA' };
  const header = txt.slice(0, iData);
  const dataStart = txt.indexOf(';', iData) + 1;

  // ---- índice de entidades: id -> [inicio del cuerpo, fin] ----
  let cap = 1 << 20;
  let S = new Int32Array(cap), E = new Int32Array(cap);
  let maxId = 0;
  const byType = new Map();   // solo los tipos que hacen falta
  const WANT = new Set(['NEXT_ASSEMBLY_USAGE_OCCURRENCE', 'PRODUCT_DEFINITION_SHAPE', 'SHAPE_DEFINITION_REPRESENTATION',
    'SHAPE_REPRESENTATION_RELATIONSHIP', 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION', 'STYLED_ITEM',
    'MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION', 'PRODUCT_DEFINITION']);
  const add = (t, id) => { let a = byType.get(t); if (!a) byType.set(t, a = []); a.push(id); };
  let unitText = null;
  const n = txt.length;
  let i = dataStart;
  while (i < n) {
    const h = txt.indexOf('#', i);
    if (h < 0) break;
    // ¿es el comienzo de una entidad "#123 = ..."? (después de ';' o al principio)
    let j = h + 1, id = 0;
    while (j < n) { const c = txt.charCodeAt(j); if (c < 48 || c > 57) break; id = id * 10 + c - 48; j++; }
    while (j < n && txt.charCodeAt(j) <= 32) j++;
    if (txt.charCodeAt(j) !== 61 /* = */) {
      if (txt.startsWith('ENDSEC', h)) break;
      i = h + 1; continue;
    }
    j++;
    while (j < n && txt.charCodeAt(j) <= 32) j++;
    const start = j;
    // fin de la entidad: ';' fuera de comillas
    let k = j, inStr = false;
    for (; k < n; k++) {
      const c = txt.charCodeAt(k);
      if (c === 39) inStr = !inStr;
      else if (c === 59 && !inStr) break;
    }
    if (id >= cap) { while (id >= cap) cap *= 2; const s2 = new Int32Array(cap), e2 = new Int32Array(cap); s2.set(S); e2.set(E); S = s2; E = e2; }
    S[id] = start; E[id] = k;
    if (id > maxId) maxId = id;
    // tipo
    if (txt.charCodeAt(start) === 40 /* ( complejo */) {
      const head = txt.slice(start, Math.min(k, start + 200));
      if (head.indexOf('REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION') >= 0 || txt.slice(start, k).indexOf('REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION') >= 0) add('RRWT', id);
      if (!unitText && head.indexOf('LENGTH_UNIT') >= 0) unitText = head;
    } else {
      let m = start;
      while (m < k) { const c = txt.charCodeAt(m); if (!((c >= 65 && c <= 90) || c === 95 || (c >= 48 && c <= 57))) break; m++; }
      const t = txt.slice(start, m);
      if (WANT.has(t)) add(t, id);
    }
    i = k + 1;
  }
  const has = (id) => id > 0 && id <= maxId && E[id] > 0;
  const body = (id) => txt.slice(S[id], E[id]);
  const typeOf = (id) => { const b = txt.slice(S[id], Math.min(E[id], S[id] + 80)); const m = /^[A-Z_0-9]+/.exec(b); return m ? m[0] : '(' };
  const refsRe = /#(\d+)/g;
  const refs = (id) => { const out = [], b = body(id); let m; refsRe.lastIndex = 0; while ((m = refsRe.exec(b))) out.push(+m[1]); return out; };
  const list = (t) => byType.get(t) || [];

  const nauos = list('NEXT_ASSEMBLY_USAGE_OCCURRENCE');

  // ---- unidades: los STEP de SolidWorks vienen en mm; si no, se escala la posición de las instancias ----
  let unit = 1;
  if (unitText) {
    if (/INCH/i.test(unitText)) unit = 25.4;
    else if (/SI_UNIT\s*\(\s*\.CENTI\./.test(unitText)) unit = 10;
    else if (/SI_UNIT\s*\(\s*\$\s*,\s*\.METRE\./.test(unitText)) unit = 1000;
  }

  // ---- productos y representaciones ----
  // PDS -> lo que define (PD o NAUO); SDR: PDS -> SR
  const pdsDef = new Map();
  for (const id of list('PRODUCT_DEFINITION_SHAPE')) { const r = refs(id); pdsDef.set(id, r[r.length - 1]); }
  const pdSR = new Map(), pdSDR = new Map();
  for (const id of list('SHAPE_DEFINITION_REPRESENTATION')) {
    const [pds, sr] = refs(id);
    const d = pdsDef.get(pds);
    if (d && !pdSR.has(d)) { pdSR.set(d, sr); pdSDR.set(d, id); }
  }
  // relaciones simples (sin transformación) de una SR con su geometría
  const plainSRR = new Map();
  for (const id of list('SHAPE_REPRESENTATION_RELATIONSHIP')) {
    for (const r of refs(id)) { let a = plainSRR.get(r); if (!a) plainSRR.set(r, a = []); a.push(id); }
  }
  // nombre del producto: PD -> formación -> PRODUCT
  const pdName = (pd) => {
    try {
      const pdf = argRefs(body(pd))[0];
      const prod = refs(pdf).find((r) => typeOf(r) === 'PRODUCT');
      const a = splitArgs(body(prod));
      return decodeName(unq(a[1]) || unq(a[0])) || 'Pieza';
    } catch (_) { return 'Pieza'; }
  };

  // ---- ensamble: hijos de cada PD con su transformación ----
  const cdsrOf = new Map();   // PDS de la NAUO -> RRWT
  for (const id of list('CONTEXT_DEPENDENT_SHAPE_REPRESENTATION')) { const [rr, pds] = refs(id); cdsrOf.set(pds, rr); }
  const nauoPDS = new Map();
  for (const [pds, d] of pdsDef) nauoPDS.set(d, pds);
  const kids = new Map(), isChild = new Set();
  for (const id of nauos) {
    const a = splitArgs(body(id));
    const parent = +a[3].slice(1), child = +a[4].slice(1);
    const rr = cdsrOf.get(nauoPDS.get(id));
    let T = IDENT;
    if (rr) T = relTransform(rr, pdSR.get(child), pdSR.get(parent));
    let k = kids.get(parent); if (!k) kids.set(parent, k = []);
    k.push({ pd: child, T });
    isChild.add(child);
  }
  // sin ensamble (una pieza sola): cada producto con forma es una raíz
  const roots = nauos.length ? [...kids.keys()].filter((pd) => !isChild.has(pd)) : [...pdSR.keys()].filter((d) => typeOf(d) === 'PRODUCT_DEFINITION');
  if (!roots.length) return { ok: false, motivo: 'sin raíz' };

  function relTransform(rr, childSR, parentSR) {
    // ( REPRESENTATION_RELATIONSHIP('','',#rep1,#rep2) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#idt) ... )
    const b = body(rr);
    const idtM = /REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION\s*\(\s*#(\d+)/.exec(b);
    if (!idtM) return IDENT;
    const idt = +idtM[1];
    if (typeOf(idt) !== 'ITEM_DEFINED_TRANSFORMATION') return IDENT;
    const r = argRefs(body(idt));
    let ax1 = r[0], ax2 = r[1];
    // el eje que está en la SR del hijo es el origen; el otro, dónde va en el padre
    const inRep = (ax, sr) => sr && has(sr) && argRefs(body(sr))[0] !== undefined && listRefs(body(sr)).includes(ax);
    let childAx = ax2, parentAx = ax1;
    if (inRep(ax1, childSR) && !inRep(ax1, parentSR)) { childAx = ax1; parentAx = ax2; }
    else if (inRep(ax2, parentSR) && !inRep(ax2, childSR)) { childAx = ax1; parentAx = ax2; }
    return mul(axisMatrix(parentAx), invRigid(axisMatrix(childAx)));
  }

  function axisMatrix(id) {
    const a = splitArgs(body(id));
    const loc = point(+a[1].slice(1));
    const z = a[2] && a[2][0] === '#' ? norm(point(+a[2].slice(1))) : [0, 0, 1];
    let x = a[3] && a[3][0] === '#' ? point(+a[3].slice(1)) : (Math.abs(z[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0]);
    const d = x[0] * z[0] + x[1] * z[1] + x[2] * z[2];
    x = norm([x[0] - d * z[0], x[1] - d * z[1], x[2] - d * z[2]]);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    // columnas (estilo three.js, column-major)
    return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, loc[0] * unit, loc[1] * unit, loc[2] * unit, 1];
  }
  function point(id) {
    const b = body(id);
    const m = /\(\s*([-+0-9.Ee]+)\s*,\s*([-+0-9.Ee]+)\s*(?:,\s*([-+0-9.Ee]+)\s*)?\)\s*\)\s*$/.exec(b);
    return m ? [+m[1], +m[2], +(m[3] || 0)] : [0, 0, 0];
  }

  // ---- piezas: cada PD con geometría propia se escribe como STEP chico ----
  const styledOf = new Map();
  for (const id of list('STYLED_ITEM')) { const r = refs(id); const it = r[r.length - 1]; let a = styledOf.get(it); if (!a) styledOf.set(it, a = []); a.push(id); }
  const mdgprOf = new Map();
  for (const id of list('MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION')) for (const r of refs(id)) { let a = mdgprOf.get(r); if (!a) mdgprOf.set(r, a = []); a.push(id); }

  const mark = new Int32Array(maxId + 1);
  let gen = 0;
  const parts = [], partOfPD = new Map();
  let threadCount = 0;
  const enc = (s) => { const o = new Uint8Array(s.length); for (let q = 0; q < s.length; q++) o[q] = s.charCodeAt(q); return o; };

  // todo lo que cuelga de "roots", sin pasar por "skip"
  function closure(roots, skip) {
    gen++;
    if (skip) for (const f of skip) mark[f] = gen;
    const out = [], stack = roots.slice();
    while (stack.length) {
      const x = stack.pop();
      if (!has(x) || mark[x] === gen) continue;
      mark[x] = gen; out.push(x);
      for (const r of refs(x)) if (mark[r] !== gen) stack.push(r);
    }
    return out;
  }

  function partFor(pd) {
    if (partOfPD.has(pd)) return partOfPD.get(pd);
    const sr = pdSR.get(pd), sdr = pdSDR.get(pd);
    let key = null;
    if (sr && sdr && (!kids.has(pd) || (plainSRR.get(sr) || []).length)) {
      const geo = [sdr, ...(plainSRR.get(sr) || [])];
      let out = closure(geo);
      // colores: STYLED_ITEM de lo que quedó adentro, con su presentación
      const styled = [];
      for (const x of out) { const st = styledOf.get(x); if (st) styled.push(...st); }
      const pres = [];
      for (const st of styled) { const m = mdgprOf.get(st); if (m) pres.push(...m); }
      // roscas modeladas: se sacan esas caras y la app dibuja un cilindro con el diámetro mayor
      const th = findThreads(out);
      const patched = new Map();
      let roots = [...geo, ...styled, ...pres];
      if (th.faces.size) {
        // estilos de las caras quitadas, afuera
        const gone = new Set(styled.filter((st) => th.faces.has(lastRef(st))));
        roots = [...geo, ...styled.filter((st) => !gone.has(st)), ...pres];
        // se borran de las listas que los nombran: cáscaras (caras) y presentaciones (estilos)
        const drop = (id, set) => body(id).replace(/#(\d+)\s*,?/g, (m, d) => set.has(+d) ? '' : m).replace(/,\s*\)/g, ')');
        for (const sh of th.shells) patched.set(sh, drop(sh, th.faces));
        for (const p of pres) patched.set(p, drop(p, gone));
        out = closure(roots, [...th.faces, ...gone]);
      } else out = closure(roots);
      key = "p" + pd;
      parts.push({ key, name: pdName(pd), bytes: stepText(out, patched), threads: th.cyl, info: th.info });
      threadCount += th.cyl.length;
    }
    partOfPD.set(pd, key);
    return key;
  }
  function stepText(out, patched) {
    out.sort((a, b) => a - b);
    const chunks = [header + 'DATA;\n'];
    for (const x of out) chunks.push('#' + x + ' = ' + ((patched && patched.get(x)) || body(x)) + ';\n');
    chunks.push('ENDSEC;\nEND-ISO-10303-21;\n');
    return enc(chunks.join(''));
  }
  // ---- roscas ----
  // Una rosca modelada en SolidWorks llega como superficies B-spline enormes (miles de puntos de
  // control) que OpenCascade tarda minutos en triangular. Se reconoce porque sus puntos de control:
  //  - están a una distancia casi constante de un eje de la pieza (entre el Ø menor y el mayor),
  //  - entre todas las caras del mismo eje dan la vuelta completa (vienen partidas), y
  //  - en cada corte perpendicular al eje el radio varía con el ángulo (hélice), cosa que no pasa
  //    en una superficie de revolución común.
  const MIN_PTS = 400;
  function axisRaw(id) {
    const a = splitArgs(body(id));
    const o = point(+a[1].slice(1));
    const z = a[2] && a[2][0] === '#' ? norm(point(+a[2].slice(1))) : [0, 0, 1];
    return { o, z };
  }
  function findThreads(out) {
    const faces = new Set(), shells = new Set(), cyl = [], info = [];
    const big = [], facesOf = new Map(), axes = [], seenAx = new Set(), cones = [];
    for (const x of out) {
      const t = typeOf(x);
      if (t === '(' ? txt.slice(S[x], Math.min(E[x], S[x] + 160)).indexOf('B_SPLINE_SURFACE') >= 0 : t === 'B_SPLINE_SURFACE_WITH_KNOTS') {
        const n = refs(x).length;
        if (n >= MIN_PTS) big.push(x);
      } else if (t === 'ADVANCED_FACE' || t === 'FACE_SURFACE') {
        const s = lastRef(x); let a = facesOf.get(s); if (!a) facesOf.set(s, a = []); a.push(x);
      } else if (t === 'CYLINDRICAL_SURFACE' || t === 'CONICAL_SURFACE' || t === 'TOROIDAL_SURFACE' || t === 'CIRCLE') {
        try {
          const a = splitArgs(body(x));
          const ax = axisRaw(+a[1].slice(1));
          const z = ax.z[2] < 0 || (ax.z[2] === 0 && (ax.z[1] < 0 || (ax.z[1] === 0 && ax.z[0] < 0))) ? [-ax.z[0], -ax.z[1], -ax.z[2]] : ax.z;
          const d = dot(ax.o, z), p = [ax.o[0] - d * z[0], ax.o[1] - d * z[1], ax.o[2] - d * z[2]];
          const rr = t === 'CYLINDRICAL_SURFACE' || t === 'CIRCLE' ? +a[2] : 0;
          const k = z.map((v) => v.toFixed(4)).join() + '|' + p.map((v) => v.toFixed(3)).join() + '|' + rr.toFixed(4);
          if (!seenAx.has(k)) { seenAx.add(k); axes.push({ o: ax.o, z, r: rr }); }
          if (t === 'CONICAL_SURFACE') cones.push({ s: x, o: ax.o, z, ang: Math.abs(+a[3]) });
        } catch (_) {}
      }
    }
    if (!axes.length) return { faces, shells, cyl, info };

    const radial = (p, ax) => {
      const v = [p[0] - ax.o[0], p[1] - ax.o[1], p[2] - ax.o[2]], t = dot(v, ax.z);
      return [Math.hypot(v[0] - t * ax.z[0], v[1] - t * ax.z[1], v[2] - t * ax.z[2]), t];
    };
    // 1) cada superficie grande: su eje y si parece un tramo de hélice
    const groups = [];
    for (const s of big) {
      const fs = facesOf.get(s);
      if (!fs) continue;
      const all = refs(s), step = Math.max(1, Math.floor(all.length / 3000));
      const pts = [];
      for (let q = 0; q < all.length; q += step) pts.push(point(all[q]));
      // eje: el candidato con el radio más parejo (muestra chica para elegir)
      const few = pts.filter((_, q) => q % Math.max(1, Math.floor(pts.length / 200)) === 0);
      let best = null, bestSp = 1e9;
      for (const ax of axes) {
        let mn = 1e300, mx = 0;
        for (const p of few) { const r = radial(p, ax)[0]; if (r < mn) mn = r; if (r > mx) mx = r; }
        const sp = mx > 0 ? (mx - mn) / mx : 1e9;
        if (sp < bestSp) { bestSp = sp; best = ax; }
      }
      if (!best || bestSp > 0.35) { info.push({ n: all.length, motivo: 'sin eje', sp: +bestSp.toFixed(3) }); continue; }
      // el grupo del mismo eje (las roscas vienen partidas en varias caras)
      let g = groups.find((c) => Math.abs(dot(c.ax.z, best.z)) > 0.999 && radial(best.o, c.ax)[0] < 1e-3 * (1 + Math.abs(dot(best.o, best.o)) ** 0.5));
      if (!g) groups.push(g = { ax: best, members: [] });
      const ax = g.ax, z = ax.z, xA = norm(Math.abs(z[0]) < 0.9 ? cross(z, [1, 0, 0]) : cross(z, [0, 1, 0])), yA = cross(z, xA);
      let rmin = 1e300, rmax = 0, t0 = 1e300, t1 = -1e300;
      const angs = [];
      const rt = pts.map((p) => {
        const [r, t] = radial(p, ax);
        if (r < rmin) rmin = r; if (r > rmax) rmax = r; if (t < t0) t0 = t; if (t > t1) t1 = t;
        const v = [p[0] - ax.o[0], p[1] - ax.o[1], p[2] - ax.o[2]];
        angs.push(Math.atan2(dot(v, yA), dot(v, xA)));
        return [r, t];
      });
      const L = t1 - t0, depth = rmax - rmin;
      // hélice: en cortes finos el radio igual varía (en una superficie de revolución no)
      const NS = 24, smin = new Array(NS).fill(1e300), smax = new Array(NS).fill(0);
      for (const [r, t] of rt) { const k = Math.min(NS - 1, Math.floor((t - t0) / (L || 1) * NS)); if (r < smin[k]) smin[k] = r; if (r > smax[k]) smax[k] = r; }
      let acc = 0, cnt = 0;
      for (let k = 0; k < NS; k++) if (smax[k] > 0) { acc += smax[k] - smin[k]; cnt++; }
      const helix = depth > 0 && cnt ? acc / cnt / depth : 0;
      const gap = maxGap(angs);
      const like = L > 0.1 * rmax && helix > 0.4 && gap < 1.5 * Math.PI;
      info.push({ n: all.length, r: +rmax.toFixed(3), L: +L.toFixed(2), sp: +bestSp.toFixed(3), helix: +helix.toFixed(2), hueco: Math.round(gap * 180 / Math.PI), like });
      if (like) g.members.push({ fs, rmin, rmax, t0, t1, angs });
    }
    // 2) un grupo es rosca si sus caras (de radio parecido) dan la vuelta completa
    // cáscaras de la pieza, para mirar solo el sólido que tiene la rosca
    const shellList = out.filter((x) => { const t = typeOf(x); return t === 'CLOSED_SHELL' || t === 'OPEN_SHELL'; });
    for (const g of groups) {
      if (!g.members.length) continue;
      const rs = g.members.map((m) => m.rmax).sort((a, b) => a - b), med = rs[rs.length >> 1];
      const ms = g.members.filter((m) => Math.abs(m.rmax - med) < 0.3 * med);
      const gap = maxGap([].concat(...ms.map((m) => m.angs)));
      if (gap > 0.55 * Math.PI) { info.push({ grupo: +med.toFixed(3), motivo: 'no da la vuelta', hueco: Math.round(gap * 180 / Math.PI) }); continue; }
      let r = 0, t0 = 1e300, t1 = -1e300;
      for (const m of ms) { r = Math.max(r, m.rmax); m.fs.forEach((f) => faces.add(f)); }
      // largo: los vértices del borde de esas caras (el barrido de la rosca sigue más allá y se recorta)
      for (const m of ms) for (const f of m.fs) for (const p of faceVerts(f)) { const t = radial(p, g.ax)[1]; if (t < t0) t0 = t; if (t > t1) t1 = t; }
      if (!(t1 > t0)) for (const m of ms) { t0 = Math.min(t0, m.t0); t1 = Math.max(t1, m.t1); }
      // interior (tuerca, agujero roscado) si la pieza tiene vértices bastante más afuera en ese tramo
      const gf = new Set(); ms.forEach((m) => m.fs.forEach((f) => gf.add(f)));
      const vpts = [];
      for (const sh of shellList) { const fl = refs(sh); if (fl.some((f) => gf.has(f))) for (const f of fl) if (!gf.has(f)) vpts.push(...faceVerts(f)); }
      const pad = 0.05 * (t1 - t0);
      const inner = vpts.some((p) => { const [pr, pt] = radial(p, g.ax); return pt > t0 + pad && pt < t1 - pad && pr > 1.25 * r; });
      cyl.push({ o: g.ax.o, z: g.ax.z, r, t0, t1, inner });
    }
    for (const c of cyl) {
      // Ø: si la pieza tiene un cilindro o círculo con ese eje y ~ese radio (cresta, vástago, borde), ese
      // (los puntos de control de una superficie racional quedan algo por fuera de la superficie real)
      let snap = 0;
      for (const ax of axes) if (ax.r && Math.abs(dot(ax.z, c.z)) > 0.999 && radial(ax.o, c)[0] < 0.01 * c.r && ax.r > 0.8 * c.r && ax.r < 1.02 * c.r && ax.r > snap) snap = ax.r;
      if (snap) c.r = snap;
      c.o = c.o.map((v) => v * unit); c.r *= unit; c.t0 *= unit; c.t1 *= unit;
    }
    // 3) roscas hechas con anillos: muchas ranuras en V de revolución (modelos de catálogo/Toolbox).
    //    No traban la lectura, pero se ven como rosca: se tapan con un cilindro (Ø mayor) si es
    //    exterior o con la pared de un agujero liso (Ø menor) si es interior. Sus caras no se tocan.
    //    Se reconocen por una fila de conos empinados (flancos) sobre un mismo eje, con el mismo Ø,
    //    poco profundos y muy juntos (paso chico frente al radio), en muchas alturas distintas
    //    (el chaflán de una tuerca hexagonal son 12 conos pero en solo 2 alturas).
    const shellsAll = out.filter((x) => { const t = typeOf(x); return t === 'CLOSED_SHELL' || t === 'OPEN_SHELL'; });
    const shellOf = new Map();
    for (const sh of shellsAll) for (const f of refs(sh)) shellOf.set(f, sh);
    const flank = [];
    for (const c of cones) {
      if (c.ang < 40 * Math.PI / 180 || c.ang > 80 * Math.PI / 180) continue;
      for (const f of facesOf.get(c.s) || []) if (!faces.has(f)) { const vs = faceVerts(f); if (vs.length) flank.push({ f, ax: c, vs }); }
    }
    const byAxis = [];
    for (const it of flank) {
      // por sólido y por eje: un espárrago y la tuerca enroscada en él comparten eje pero no sólido
      const sh = shellOf.get(it.f) || 0;
      let g = byAxis.find((q) => q.sh === sh && Math.abs(dot(q.ax.z, it.ax.z)) > 0.999 && radial(it.ax.o, q.ax)[0] < 1e-3 * (1 + Math.hypot(...it.ax.o)));
      if (!g) byAxis.push(g = { sh, ax: it.ax, items: [] });
      let rlo = 1e300, rhi = 0, tlo = 1e300, thi = -1e300;
      for (const p of it.vs) { const [r, t] = radial(p, g.ax); rlo = Math.min(rlo, r); rhi = Math.max(rhi, r); tlo = Math.min(tlo, t); thi = Math.max(thi, t); }
      g.items.push({ f: it.f, rlo, rhi, tlo, thi, tc: (tlo + thi) / 2 });
    }
    for (const g of byAxis) {
      g.items.sort((a, b) => a.tc - b.tc);
      const runs = [];
      let run = null;
      for (const it of g.items) {
        if (run && Math.abs(it.rhi - run.ref) < 0.12 * run.ref && it.tc - run.last < 0.6 * run.ref) { run.items.push(it); run.last = it.tc; }
        else runs.push(run = { ref: it.rhi, last: it.tc, items: [it] });
      }
      for (const rn of runs) {
        const its = rn.items;
        if (its.length < 6) continue;
        const ts = [...new Set(its.map((i) => Math.round(i.tc / (0.02 * rn.ref))))].sort((a, b) => a - b);
        if (ts.length < 6) continue;
        let rmaj = 0, rmin = 1e300, t0 = 1e300, t1 = -1e300;
        for (const i of its) { rmaj = Math.max(rmaj, i.rhi); rmin = Math.min(rmin, i.rlo); t0 = Math.min(t0, i.tlo); t1 = Math.max(t1, i.thi); }
        const gaps = []; for (let q = 1; q < ts.length; q++) gaps.push((ts[q] - ts[q - 1]) * 0.02 * rn.ref);
        gaps.sort((a, b) => a - b);
        const paso = gaps[gaps.length >> 1];
        const ok = (rmaj - rmin) / rmaj < 0.25 && paso < 0.35 * rmaj;
        info.push({ anillos: its.length, alturas: ts.length, r: +rmaj.toFixed(3), rmin: +rmin.toFixed(3), L: +(t1 - t0).toFixed(2), paso: +paso.toFixed(3), ok });
        if (!ok) continue;
        // interior o exterior: el sentido de las caras de los flancos. La normal del cono apunta hacia
        // afuera del eje; si las caras van al revés (.F.) el material está afuera: tuerca o agujero.
        const inner = its.filter((i) => splitArgs(body(i.f)).pop() === '.T.').length < its.length / 2;
        const o = g.ax.o.map((v) => v * unit);
        cyl.push({ o, z: g.ax.z, r: (inner ? rmin : rmaj) * unit, t0: t0 * unit, t1: t1 * unit, inner, anillos: true });
      }
    }
    if (faces.size) for (const x of out) {
      const t = typeOf(x);
      if ((t === 'CLOSED_SHELL' || t === 'OPEN_SHELL') && refs(x).some((r) => faces.has(r))) shells.add(x);
    }
    return { faces, shells, cyl, info };
  }

  // vértices del borde de una cara: cara -> lazos -> aristas -> vértices
  function faceVerts(f) {
    const out = [];
    for (const b of refs(f)) {
      const tb = typeOf(b);
      if (tb !== 'FACE_OUTER_BOUND' && tb !== 'FACE_BOUND') continue;
      const loop = refs(b)[0];
      if (typeOf(loop) !== 'EDGE_LOOP') continue;
      for (const oe of refs(loop)) {
        const ec = lastRef(oe);
        if (typeOf(ec) !== 'EDGE_CURVE') continue;
        for (const v of refs(ec).slice(0, 2)) if (typeOf(v) === 'VERTEX_POINT') out.push(point(lastRef(v)));
      }
    }
    return out;
  }
  const lastRef = (id) => { const r = refs(id); return r[r.length - 1]; };

  // ---- árbol con matrices de mundo ----
  function node(pd, W, depth) {
    if (depth > 64) throw new Error('ensamble con ciclos');
    const nd = { name: pdName(pd), part: partFor(pd), m: W, children: [] };
    const ks = kids.get(pd) || [];
    const count = new Map(), seen = new Map();
    for (const k of ks) count.set(k.pd, (count.get(k.pd) || 0) + 1);
    for (const k of ks) {
      const c = node(k.pd, mul(W, k.T), depth + 1);
      if (count.get(k.pd) > 1) { const s = (seen.get(k.pd) || 0) + 1; seen.set(k.pd, s); c.name += ' <' + s + '>'; }
      nd.children.push(c);
    }
    return nd;
  }
  const tops = roots.map((r) => node(r, IDENT, 0));
  const tree = tops.length === 1 ? tops[0] : { name: 'Ensamble', part: null, m: IDENT, children: tops };
  if (!parts.length) return { ok: false, motivo: 'sin piezas' };
  // archivo chico y sin roscas: se lee entero como siempre
  if (u8.length < minSize && !threadCount) return { ok: false, motivo: 'chico' };
  return { ok: true, tree, parts, threadCount };
}

// ---------- utilidades ----------
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
function invRigid(m) {
  // inversa de rotación + traslación: R^T y -R^T t
  const o = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
  o[12] = -(o[0] * m[12] + o[4] * m[13] + o[8] * m[14]);
  o[13] = -(o[1] * m[12] + o[5] * m[13] + o[9] * m[14]);
  o[14] = -(o[2] * m[12] + o[6] * m[13] + o[10] * m[14]);
  return o;
}
// el mayor hueco entre ángulos (radianes), contando la vuelta
function maxGap(a) {
  if (!a.length) return 2 * Math.PI;
  const s = Float64Array.from(a).sort();
  let g = s[0] + 2 * Math.PI - s[s.length - 1];
  for (let i = 1; i < s.length; i++) g = Math.max(g, s[i] - s[i - 1]);
  return g;
}
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
// separa los argumentos de nivel superior de "TIPO ( a, b, (c, d), 'e,f' )"
function splitArgs(b) {
  const i = b.indexOf('('), out = [];
  let depth = 0, inStr = false, cur = '';
  for (let k = i + 1; k < b.length; k++) {
    const c = b[k];
    if (inStr) { cur += c; if (c === "'") inStr = false; continue; }
    if (c === "'") { inStr = true; cur += c; continue; }
    if (c === '(') depth++;
    if (c === ')') { if (depth === 0) break; depth--; }
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}
function argRefs(b) { return splitArgs(b).filter((a) => a[0] === '#').map((a) => +a.slice(1)); }
function listRefs(b) { const out = []; const re = /#(\d+)/g; let m; while ((m = re.exec(b))) out.push(+m[1]); return out; }
function unq(s) { return s && s[0] === "'" ? s.slice(1, -1).replace(/''/g, "'") : ''; }
// \X2\00F3\X0\ -> ó ; \X\E9 -> é ; \S\ (latin1 alto)
function decodeName(s) {
  return s.replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (_, h) => { let o = ''; for (let i = 0; i + 4 <= h.length; i += 4) o += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return o; })
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c) => String.fromCharCode(c.charCodeAt(0) + 128)).trim();
}
