// Web Worker: divide un STEP de ensamble en un STEP chico por cada pieza distinta, más el árbol
// del ensamble con la posición de cada instancia. Así OpenCascade lee las piezas de a una
// (cada pieza repetida una sola vez) y nunca tiene el ensamble entero en memoria: un ensamble
// que leído de una vez pasa los 2 GB del lector se lee pieza por pieza con unos cientos de MB.
// Si el archivo no tiene estructura de ensamble que se entienda, responde { ok:false } y la app
// lo lee entero como siempre.

onmessage = (ev) => {
  const buffer = ev.data.buffer;
  let r;
  try { r = partir(buffer); } catch (e) { r = { ok: false, motivo: String((e && e.message) || e) }; }
  // si no se pudo dividir, el archivo vuelve entero para leerlo como siempre
  if (r.ok) postMessage(r, r.parts.map((p) => p.bytes.buffer));
  else { r.buffer = buffer; postMessage(r, [buffer]); }
};

function partir(buffer) {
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
  if (!nauos.length) return { ok: false, motivo: 'no es un ensamble' };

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
  const roots = [...kids.keys()].filter((pd) => !isChild.has(pd));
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
  const enc = (s) => { const o = new Uint8Array(s.length); for (let q = 0; q < s.length; q++) o[q] = s.charCodeAt(q); return o; };

  function partFor(pd) {
    if (partOfPD.has(pd)) return partOfPD.get(pd);
    const sr = pdSR.get(pd), sdr = pdSDR.get(pd);
    let key = null;
    if (sr && sdr) {
      const srr = (plainSRR.get(sr) || []);
      const leaf = !kids.has(pd);
      if (leaf || srr.length) {
        gen++;
        const out = [];
        const stack = [sdr, ...srr];
        const visit = () => {
          while (stack.length) {
            const x = stack.pop();
            if (!has(x) || mark[x] === gen) continue;
            mark[x] = gen; out.push(x);
            for (const r of refs(x)) if (mark[r] !== gen) stack.push(r);
          }
        };
        visit();
        // colores: STYLED_ITEM de lo que quedó adentro, con su presentación
        const base = out.length;
        for (let q = 0; q < base; q++) { const st = styledOf.get(out[q]); if (st) for (const s of st) stack.push(s); }
        visit();
        for (let q = base; q < out.length; q++) { const m = mdgprOf.get(out[q]); if (m) for (const s of m) stack.push(s); }
        visit();
        out.sort((a, b) => a - b);
        let s = header + 'DATA;\n';
        const chunks = [s];
        for (const x of out) chunks.push('#' + x + ' = ' + body(x) + ';\n');
        chunks.push('ENDSEC;\nEND-ISO-10303-21;\n');
        key = 'p' + pd;
        parts.push({ key, name: pdName(pd), bytes: enc(chunks.join('')) });
      }
    }
    partOfPD.set(pd, key);
    return key;
  }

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
  return { ok: true, tree, parts };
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
