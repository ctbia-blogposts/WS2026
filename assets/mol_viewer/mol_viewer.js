/*!
 * mol_viewer: live 3D molecules (mmCIF, PDB) in a web page, drawn with WebGL2.
 * Extracted from web_slides' view3d add-on (tools/view3d). No dependencies, no build step.
 *
 *   <div class="mol-viewer" data-src="/assets/mol/1ubq.cif" data-style="cartoon"
 *        data-turn="20,-12" data-zoom="1" data-spin="0.15" data-highlight="A:20-30">
 *     <span class="mol-label" data-at="A:48">Lys 48</span>
 *   </div>
 *
 * Styles: cartoon, trace, ball-and-stick, spacefill, none; each with a selection after a colon,
 * several separated by commas ("cartoon,ball-and-stick:ligand").
 * Selections: all, polymer, protein, nucleic, ligand, water, A, A:20-30, 20-30; unions by spaces or +.
 * Colors: the --mol-* custom properties (mol_viewer.css).
 * Scripts: MolViewer.mount(el, options) -> view; view.style(text), view.highlight(sel),
 * view.camera({ turn: [y, x], zoom }), view.labels([{ at, text, color }]).
 */
(() => {
'use strict';

/* ================================================================== molecule files */

/* ------------------------------------------------------------------ text mmCIF */

// Whitespace tokens of one line; '...' and "..." quote (a quote ends only before whitespace).
function tokens(line, out) {
  out.length = 0;
  let i = 0; const n = line.length;
  while (i < n) {
    const c = line.charCodeAt(i);
    if (c === 32 || c === 9) { i++; continue; }
    if ((c === 39 || c === 34) && (i === 0 || line.charCodeAt(i - 1) === 32 || line.charCodeAt(i - 1) === 9)) {
      let j = i + 1;
      while (j < n && !(line.charCodeAt(j) === c && (j + 1 === n || line.charCodeAt(j + 1) === 32 || line.charCodeAt(j + 1) === 9))) j++;
      out.push(line.slice(i + 1, j)); i = j + 1;
    } else {
      let j = i;
      while (j < n && line.charCodeAt(j) !== 32 && line.charCodeAt(j) !== 9) j++;
      out.push(line.slice(i, j)); i = j;
    }
  }
  return out;
}

/** Categories of a text mmCIF as columns: { atom_site: { rows, col(name) -> array } }. Loops and single rows. */
function cifText(text, wanted) {
  const lines = text.split(/\r?\n/); const found = {}; const tok = [];
  const add = (cat, fields, rows) => {
    found[cat] = { rows: rows.length, col(name) { const k = fields.indexOf(name); return k < 0 ? null : rows.map(r => r[k]); } };
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('loop_')) {
      const head = lines[i + 1] || ''; const dot = head.indexOf('.');
      const cat = head.slice(1, dot);
      if (!wanted.includes(cat)) continue;
      const fields = []; let j = i + 1;
      while (j < lines.length && lines[j].startsWith('_' + cat + '.')) { fields.push(lines[j].slice(dot + 1).trim()); j++; }
      const rows = []; let row = [];
      for (; j < lines.length; j++) {
        const l = lines[j];
        if (l[0] === '#' || l.startsWith('loop_') || l[0] === '_') break;
        if (l[0] === ';') { // a text field over several lines
          const parts = [l.slice(1)];
          while (++j < lines.length && lines[j][0] !== ';') parts.push(lines[j]);
          row.push(parts.join('\n'));
        } else row.push(...tokens(l, tok));
        while (row.length >= fields.length) { rows.push(row.slice(0, fields.length)); row = row.slice(fields.length); }
      }
      add(cat, fields, rows); i = j - 1;
    } else if (line[0] === '_') {
      const dot = line.indexOf('.'); const cat = line.slice(1, dot);
      if (!wanted.includes(cat) || found[cat]) continue;
      const fields = []; const row = [];
      let j = i;
      while (j < lines.length && lines[j].startsWith('_' + cat + '.')) {
        const t = tokens(lines[j], tok);
        fields.push(t[0].slice(dot + 1));
        if (t.length > 1) row.push(t[1]);
        else if ((lines[j + 1] || '')[0] === ';') { const parts = []; j++; while (++j < lines.length && lines[j][0] !== ';') parts.push(lines[j]); row.push(parts.join('\n')); }
        else { j++; row.push(tokens(lines[j], tok)[0]); }
        j++;
      }
      add(cat, fields, [row]); i = j - 1;
    }
  }
  return found;
}

/* ------------------------------------------------------------------ BinaryCIF */

// MessagePack, the subset BinaryCIF uses.

/* ------------------------------------------------------------------ molecules */

const CATEGORIES = ['atom_site', 'struct_conf', 'struct_sheet_range'];
const WATER = new Set(['HOH', 'WAT', 'DOD', 'H2O']);

/** Atoms of the first model without hydrogens, as columns; secondary structure as ranges. */
function fromCif(found) {
  const A = found.atom_site;
  if (!A) throw new Error('no atom_site in this file');
  const col = name => A.col(name) || [];
  const model = col('pdbx_PDB_model_num'); const el = col('type_symbol');
  const keep = []; const first = model.length ? model[0] : null;
  for (let i = 0; i < A.rows; i++) if ((first === null || model[i] == first) && el[i] !== 'H' && el[i] !== 'D') keep.push(i); // eslint-disable-line eqeqeq
  const pick = (values, num) => { const out = num ? new Float32Array(keep.length) : new Array(keep.length); keep.forEach((r, k) => { out[k] = num ? +values[r] : String(values[r]); }); return out; };
  const seqOf = values => { const out = new Int32Array(keep.length); keep.forEach((r, k) => { const v = values[r]; out[k] = v === '.' || v === '?' || v === '' || v === undefined ? -1 << 30 : +v; }); return out; };
  const atoms = {
    n: keep.length,
    x: pick(col('Cartn_x'), true), y: pick(col('Cartn_y'), true), z: pick(col('Cartn_z'), true),
    el: pick(el), name: pick(col('label_atom_id')), comp: pick(col('label_comp_id')),
    asym: pick(col('label_asym_id')), chain: pick(A.col('auth_asym_id') || col('label_asym_id')),
    seq: seqOf(col('label_seq_id')), auth: seqOf(A.col('auth_seq_id') || col('label_seq_id')),
  };
  const ss = [];
  const ranges = (cat, kind) => {
    const C = found[cat]; if (!C) return;
    const a = C.col('beg_label_asym_id'); const s = C.col('beg_label_seq_id'); const e = C.col('end_label_seq_id');
    const type = cat === 'struct_conf' ? C.col('conf_type_id') : null;
    for (let i = 0; i < C.rows; i++) if (!type || /^HELX/.test(type[i])) ss.push([String(a[i]), +s[i], +e[i], kind]);
  };
  ranges('struct_conf', 'H'); ranges('struct_sheet_range', 'E');
  return { kind: 'molecule', atoms, ss };
}

function fromPdb(text) {
  const lines = text.split(/\r?\n/);
  const cols = { x: [], y: [], z: [], el: [], name: [], comp: [], asym: [], chain: [], seq: [], auth: [] };
  const ss = []; let residue = 0; let lastKey = '';
  for (const l of lines) {
    const rec = l.slice(0, 6);
    if (rec === 'ENDMDL') break;
    if (rec === 'HELIX ') ss.push([l[19].trim() || ' ', +l.slice(21, 25), +l.slice(33, 37), 'H']);
    else if (rec === 'SHEET ') ss.push([l[21].trim() || ' ', +l.slice(22, 26), +l.slice(33, 37), 'E']);
    if (rec !== 'ATOM  ' && rec !== 'HETATM') continue;
    const name = l.slice(12, 16).trim();
    const el = (l.slice(76, 78).trim() || name.replace(/[^A-Za-z]/g, '').slice(0, 1)).toUpperCase();
    if (el === 'H' || el === 'D') continue;
    const chain = l[21].trim() || ' '; const auth = +l.slice(22, 26); const comp = l.slice(17, 20).trim();
    const key = chain + auth + l[26];
    if (key !== lastKey) { residue++; lastKey = key; }
    cols.x.push(+l.slice(30, 38)); cols.y.push(+l.slice(38, 46)); cols.z.push(+l.slice(46, 54));
    cols.el.push(el.length > 1 ? el[0] + el.slice(1).toLowerCase() : el); cols.name.push(name); cols.comp.push(comp);
    cols.chain.push(chain); cols.asym.push(chain);
    cols.auth.push(auth); cols.seq.push(rec === 'ATOM  ' ? auth : -1 << 30);
  }
  const atoms = { n: cols.x.length, x: Float32Array.from(cols.x), y: Float32Array.from(cols.y), z: Float32Array.from(cols.z), el: cols.el, name: cols.name, comp: cols.comp, asym: cols.asym, chain: cols.chain, seq: Int32Array.from(cols.seq), auth: Int32Array.from(cols.auth) };
  // PDB ranges count in author numbers, which here are also the sequence numbers.
  return { kind: 'molecule', atoms, ss };
}

/** The data of a file by its name (.cif, .mmcif, .pdb, .ent): bytes is a Uint8Array. */
function read(name, bytes) {
  const ext = name.toLowerCase().split(/[?#]/)[0].split('.').pop();
  const text = new TextDecoder().decode(bytes);
  if (ext === 'cif' || ext === 'mmcif') return fromCif(cifText(text, CATEGORIES));
  if (ext === 'pdb' || ext === 'ent') return fromPdb(text);
  throw new Error(`mol_viewer: cannot read .${ext} (cif, mmcif, pdb, ent)`);
}

/* ------------------------------------------------------------------ structure */

const NONE = -1 << 30;

/**
 * Centred positions, residues, chains and their backbone (C-alpha or P), secondary
 * structure per backbone residue (from the file, else from C-alpha distances), flags.
 */
function structure(data, origin) {
  const a = data.atoms; const n = a.n;
  const pos = new Float32Array(3 * n);
  let cx = 0; let cy = 0; let cz = 0;
  if (!origin) { // origin: the coordinates as given, turned about (0, 0, 0)
    for (let i = 0; i < n; i++) { cx += a.x[i]; cy += a.y[i]; cz += a.z[i]; }
    cx /= n || 1; cy /= n || 1; cz /= n || 1;
  }
  let radius = 0;
  for (let i = 0; i < n; i++) {
    pos[3 * i] = a.x[i] - cx; pos[3 * i + 1] = a.y[i] - cy; pos[3 * i + 2] = a.z[i] - cz;
    radius = Math.max(radius, Math.hypot(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]));
  }
  // kind per atom: 1 protein, 2 nucleic, 3 ligand, 4 water
  const kind = new Uint8Array(n); const res = new Int32Array(n);
  const backbone = []; // { atom, asym, seq, nucleic }
  let r = -1; let lastKey = '';
  const residues = []; // first atom of each residue
  for (let i = 0; i < n; i++) {
    const key = a.asym[i] + ':' + a.seq[i] + ':' + (a.seq[i] === NONE ? a.auth[i] + a.comp[i] : '');
    if (key !== lastKey) { r++; lastKey = key; residues.push(i); }
    res[i] = r;
  }
  residues.push(n);
  for (let k = 0; k + 1 < residues.length; k++) {
    const from = residues[k]; const to = residues[k + 1];
    let ca = -1; let p = -1; let c4 = -1;
    for (let i = from; i < to; i++) { const nm = a.name[i]; if (nm === 'CA' && a.el[i] === 'C') ca = i; else if (nm === 'P') p = i; else if (nm === "C4'" || nm === 'C4*') c4 = i; }
    const water = WATER.has(a.comp[from]);
    const polymer = a.seq[from] !== NONE;
    const t = water ? 4 : !polymer ? 3 : ca >= 0 ? 1 : (p >= 0 || c4 >= 0) ? 2 : 3;
    for (let i = from; i < to; i++) kind[i] = t;
    if (t === 1 || t === 2) backbone.push({ atom: t === 1 ? ca : p >= 0 ? p : c4, asym: a.asym[from], seq: a.seq[from], nucleic: t === 2, res: k });
  }
  // chains of the backbone: a new one at a new asym, where the numbering skips (missing residues), or a gap over 8 A
  const chains = [];
  backbone.forEach((b, k) => {
    const prev = backbone[k - 1];
    const gap = prev && (() => { const i = 3 * b.atom; const j = 3 * prev.atom; return Math.hypot(pos[i] - pos[j], pos[i + 1] - pos[j + 1], pos[i + 2] - pos[j + 2]); })();
    if (!prev || prev.asym !== b.asym || prev.nucleic !== b.nucleic || b.seq !== prev.seq + 1 || gap > 8) chains.push({ from: k, to: k + 1, nucleic: b.nucleic });
    else chains[chains.length - 1].to = k + 1;
  });
  const ss = new Array(backbone.length).fill('C');
  if (data.ss && data.ss.length) {
    const ranges = {}; data.ss.forEach(([asym, s, e, t]) => { (ranges[asym] = ranges[asym] || []).push([s, e, t]); });
    backbone.forEach((b, k) => { (ranges[b.asym] || []).forEach(([s, e, t]) => { if (b.seq >= s && b.seq <= e) ss[k] = t; }); });
  } else assign(backbone, chains, pos, ss);
  // The camera frames most of it: a loose end (a tail, a far ligand) may leave the frame.
  const far = new Float32Array(n);
  for (let i = 0; i < n; i++) far[i] = Math.hypot(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
  far.sort();
  const extent = radius || 1;
  radius = Math.min(radius, 1.2 * (far[Math.floor(0.9 * (n - 1))] || radius)) || 1;
  return { kind: 'molecule', n, pos, radius, extent, el: a.el, name: a.name, comp: a.comp, chain: a.chain, auth: a.auth, kindOf: kind, res, backbone, chains, ss: ss.join('') };
}

// Secondary structure from C-alpha distances alone (helix: i..i+3 about 5.3 A, i..i+4 about
// 6.2 A; strand: stretched, i..i+2 over 6.4 A), runs of at least 4 (helix) and 3 (strand).
function assign(backbone, chains, pos, ss) {
  const d = (i, j) => { const a = 3 * backbone[i].atom; const b = 3 * backbone[j].atom; return Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]); };
  chains.forEach(c => {
    if (c.nucleic) return;
    const mark = new Array(c.to - c.from).fill('C');
    for (let i = c.from; i + 4 < c.to; i++) {
      if (Math.abs(d(i, i + 3) - 5.3) < 0.6 && Math.abs(d(i, i + 4) - 6.2) < 0.8) for (let k = 0; k < 5; k++) mark[i - c.from + k] = 'H';
    }
    for (let i = c.from; i + 2 < c.to; i++) {
      if (mark[i - c.from] === 'C' && d(i, i + 2) > 6.4 && (i + 3 >= c.to || d(i, i + 3) > 9.5)) for (let k = 0; k < 3; k++) if (mark[i - c.from + k] === 'C') mark[i - c.from + k] = 'E';
    }
    // short runs go back to coil
    const runs = (t, min) => { for (let i = 0; i < mark.length;) { let j = i; while (j < mark.length && mark[j] === t) j++; if (j > i && j - i < min) for (let k = i; k < j; k++) mark[k] = 'C'; i = Math.max(j, i + 1); } };
    runs('H', 4); runs('E', 3);
    mark.forEach((t, k) => { ss[c.from + k] = t; });
  });
}

/** The atoms of a selection, 1 for selected. */
function select(S, text) {
  const out = new Uint8Array(S.n);
  const terms = String(text || 'all').trim().split(/[\s+]+/).filter(Boolean);
  terms.forEach(term => {
    const t = term.toLowerCase();
    const KIND = { protein: [1], nucleic: [2], ligand: [3], water: [4], polymer: [1, 2] };
    if (t === 'all') { out.fill(1); return; }
    if (KIND[t]) { for (let i = 0; i < S.n; i++) if (KIND[t].includes(S.kindOf[i])) out[i] = 1; return; }
    const m = /^([A-Za-z0-9]+)?(?::?(-?\d+)(?:-(-?\d+))?)?$/.exec(term);
    if (!m) throw new Error(`3D view: selection "${term}"? (all, polymer, protein, nucleic, ligand, water, A, A:20-30, 20-30)`);
    let chain = m[1]; let from = m[2] !== undefined ? +m[2] : null;
    if (chain !== undefined && /^\d+$/.test(chain) && from === null && !S.chain.includes(chain)) { from = +chain; chain = undefined; } // "20" alone: a residue
    const to = m[3] !== undefined ? +m[3] : from;
    for (let i = 0; i < S.n; i++) {
      if (chain !== undefined && S.chain[i] !== chain) continue;
      if (from !== null && (S.auth[i] < from || S.auth[i] > to)) continue;
      out[i] = 1;
    }
  });
  return out;
}

/* ================================================================== shapes */

const G = (() => {
/*
 * Shapes of a molecule for the GPU: spheres (spacefill, ball-and-stick), bonds, and tubes
 * along the backbone (cartoon: ribbons for helices, arrows for strands; trace: round).
 * Colors are indices into the palette (PAL), so a new theme changes uniforms only.
 */

// The palette: CSS custom properties of the view, in the order of PAL (mol_viewer.css sets them).
const ROLES = ['--mol-carbon', '--mol-nitrogen', '--mol-oxygen', '--mol-sulfur', '--mol-phosphorus', '--mol-other', '--mol-helix', '--mol-strand', '--mol-coil', '--mol-nucleic', '--mol-ligand'];
const PAL = { C: 0, N: 1, O: 2, S: 3, P: 4, other: 5, helix: 6, strand: 7, coil: 8, nucleic: 9, ligand: 10 };

const VDW = { C: 1.7, N: 1.55, O: 1.52, S: 1.8, P: 1.8, F: 1.47, Cl: 1.75, Br: 1.85, I: 1.98, Se: 1.9 };
const COV = { C: 0.76, N: 0.71, O: 0.66, S: 1.05, P: 1.07, F: 0.57, Cl: 1.02, Br: 1.2, I: 1.39, Se: 1.2 };
const vdw = el => VDW[el] || 1.8;
const elementPal = (el, kind) => (el === 'C' ? (kind === 3 ? PAL.ligand : PAL.C) : PAL[el] !== undefined && PAL[el] < 5 ? PAL[el] : PAL.other);

/** Sphere instances of the selected atoms: centre, radius, palette index, atom. */
function spheres(S, mask, scale, fixed) {
  const list = []; for (let i = 0; i < S.n; i++) if (mask[i]) list.push(i);
  const center = new Float32Array(3 * list.length); const radius = new Float32Array(list.length);
  const pal = new Float32Array(list.length); const atom = new Int32Array(list.length);
  list.forEach((i, k) => {
    center.set(S.pos.subarray(3 * i, 3 * i + 3), 3 * k);
    radius[k] = fixed || (scale ? vdw(S.el[i]) * scale : 0.5);
    pal[k] = elementPal(S.el[i], S.kindOf[i]); atom[k] = i;
  });
  return { count: list.length, center, radius, pal, atom };
}

/** Bonds between selected atoms by distance (covalent radii + 0.45 A), as half-bonds. */
function bonds(S, mask) {
  const cell = 2.2; const grid = new Map(); const P = S.pos;
  const key = (x, y, z) => `${x},${y},${z}`;
  for (let i = 0; i < S.n; i++) {
    if (!mask[i] || S.kindOf[i] === 4) continue;
    const k = key(Math.floor(P[3 * i] / cell), Math.floor(P[3 * i + 1] / cell), Math.floor(P[3 * i + 2] / cell));
    (grid.get(k) || grid.set(k, []).get(k)).push(i);
  }
  const pairs = [];
  grid.forEach((atoms, k) => {
    const [cx, cy, cz] = k.split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const other = grid.get(key(cx + dx, cy + dy, cz + dz)); if (!other) continue;
      atoms.forEach(i => other.forEach(j => {
        if (j <= i) return;
        const d = Math.hypot(P[3 * i] - P[3 * j], P[3 * i + 1] - P[3 * j + 1], P[3 * i + 2] - P[3 * j + 2]);
        if (d > 0.4 && d < (COV[S.el[i]] || 0.8) + (COV[S.el[j]] || 0.8) + 0.45) pairs.push(i, j);
      }));
    }
  });
  const n = pairs.length; // two halves per bond
  const a = new Float32Array(3 * n); const b = new Float32Array(3 * n); const pal = new Float32Array(n); const atom = new Int32Array(n);
  for (let k = 0; k < n; k += 2) {
    const i = pairs[k]; const j = pairs[k + 1];
    const mid = [0, 1, 2].map(c => (P[3 * i + c] + P[3 * j + c]) / 2);
    a.set(P.subarray(3 * i, 3 * i + 3), 3 * k); b.set(mid, 3 * k);
    a.set(P.subarray(3 * j, 3 * j + 3), 3 * k + 3); b.set(mid, 3 * k + 3);
    pal[k] = elementPal(S.el[i], S.kindOf[i]); pal[k + 1] = elementPal(S.el[j], S.kindOf[j]);
    atom[k] = i; atom[k + 1] = j;
  }
  return { count: n, a, b, pal, atom };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, f) => [a[0] * f, a[1] * f, a[2] * f];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Tubes along the backbone of the selected residues: a Catmull-Rom spline through C-alpha
 * (or P) with frames from the residue normals (the bisector, flipped along strands).
 * Cartoon: helices and strands as flat ribbons, strand ends as arrows, loops
 * and nucleic acids round; trace: round everywhere.
 */
function tubes(S, mask, mode) {
  const pos = []; const nor = []; const pal = []; const atom = []; const idx = [];
  const big = S.backbone.length > 4000;
  const K = big ? 3 : 7; const SIDES = big ? 6 : 10;
  S.chains.forEach(ch => {
    // runs of selected residues inside this chain
    let k = ch.from;
    while (k < ch.to) {
      while (k < ch.to && !mask[S.backbone[k].atom]) k++;
      const from = k;
      while (k < ch.to && mask[S.backbone[k].atom]) k++;
      if (k - from >= 2) run(from, k, ch.nucleic);
    }
  });
  function run(from, to, nucleic) {
    const B = S.backbone.slice(from, to);
    const P = B.map(b => [S.pos[3 * b.atom], S.pos[3 * b.atom + 1], S.pos[3 * b.atom + 2]]);
    const ss = nucleic ? 'C'.repeat(B.length) : S.ss.slice(from, to);
    const round = mode === 'trace' || nucleic;  // trace: a round tube, colored by secondary structure
    const n = P.length;
    const N = P.map((p, i) => (i === 0 || i === n - 1 ? null : norm(add(sub(P[i - 1], p), sub(P[i + 1], p)))));
    if (n > 2) { N[0] = N[1]; N[n - 1] = N[n - 2]; } else { const t = norm(sub(P[1], P[0])); N[0] = N[1] = norm(cross(t, Math.abs(t[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])); }
    for (let i = 1; i < n; i++) if (dot(N[i], N[i - 1]) < 0) N[i] = scale(N[i], -1);
    const ends = new Set(); if (!round) for (let i = 0; i < n; i++) if (ss[i] === 'E' && ss[i + 1] !== 'E') ends.add(i);
    const pts = [];
    for (let i = 0; i + 1 < n; i++) {
      const p0 = P[Math.max(0, i - 1)]; const p1 = P[i]; const p2 = P[i + 1]; const p3 = P[Math.min(n - 1, i + 2)];
      for (let s = 0; s < K; s++) {
        const t = s / K; const t2 = t * t; const t3 = t2 * t;
        const p = [0, 1, 2].map(c => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t3));
        const r = t < 0.5 ? i : i + 1;
        pts.push({ p, nv: norm(add(scale(N[i], 1 - t), scale(N[i + 1], t))), ss: ss[r], r, u: i + t });
      }
    }
    pts.push({ p: P[n - 1], nv: N[n - 1], ss: ss[n - 1], r: n - 1, u: n - 1 });
    const base = pos.length / 3;
    pts.forEach((q, k) => {
      const t = norm(sub(pts[Math.min(pts.length - 1, k + 1)].p, pts[Math.max(0, k - 1)].p));
      const w = norm(cross(t, q.nv)); const v = cross(w, t);
      let a = 0.4; let b = 0.4;
      if (nucleic) { a = b = 0.9; }
      else if (round) { a = b = q.ss === 'C' ? 0.35 : 0.6; }
      else if (q.ss === 'H') { a = 1.4; b = 0.3; }
      else if (q.ss === 'E') {
        a = 1.3; b = 0.3;
        const end = [...ends].find(e => e >= q.u - 1e-9 && e - 1 <= q.u); // the arrow over the last residue of a strand
        if (end !== undefined && q.u >= end - 1) a = Math.max(0.35, 2.3 * (end - q.u) + 0.35);
      }
      const color = nucleic ? PAL.nucleic : q.ss === 'H' ? PAL.helix : q.ss === 'E' ? PAL.strand : PAL.coil;
      const at = B[q.r].atom;
      for (let s = 0; s < SIDES; s++) {
        const ang = 2 * Math.PI * s / SIDES; const cs = Math.cos(ang); const sn = Math.sin(ang);
        // a rounded rectangle for ribbons (flat faces lit evenly), an ellipse for tubes
        const flat = b < a * 0.5;
        const e = flat ? [Math.sign(cs) * Math.pow(Math.abs(cs), 0.35), Math.sign(sn) * Math.pow(Math.abs(sn), 0.35)] : [cs, sn];
        pos.push(...add(q.p, add(scale(w, a * e[0]), scale(v, b * e[1]))));
        nor.push(...norm(add(scale(w, flat ? e[0] * e[0] * e[0] / a : cs / a), scale(v, flat ? e[1] * e[1] * e[1] / b : sn / b))));
        pal.push(color); atom.push(at);
      }
    });
    for (let k = 0; k + 1 < pts.length; k++) {
      for (let s = 0; s < SIDES; s++) {
        const a = base + k * SIDES + s; const b = base + k * SIDES + (s + 1) % SIDES;
        idx.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
      }
    }
    // caps at both ends
    [0, pts.length - 1].forEach((k, end) => {
      const c = pos.length / 3; const q = pts[k];
      const t = norm(sub(pts[Math.min(pts.length - 1, k + 1)].p, pts[Math.max(0, k - 1)].p));
      pos.push(...q.p); nor.push(...(end ? t : scale(t, -1))); pal.push(pal[pal.length - 1]); atom.push(B[q.r].atom);
      for (let s = 0; s < SIDES; s++) { const a = base + k * SIDES + s; const b = base + k * SIDES + (s + 1) % SIDES; if (end) idx.push(a, b, c); else idx.push(b, a, c); }
    });
  }
  return { count: idx.length, pos: new Float32Array(pos), nor: new Float32Array(nor), pal: new Float32Array(pal), atom: new Int32Array(atom), idx: new Uint32Array(idx) };
}
return { ROLES, PAL, spheres, bonds, tubes };
})();

/* ================================================================== WebGL2 */

const GL = (() => {
/*
 * One WebGL2 context for every 3D view of the page (browsers allow about 16 contexts; a
 * slide may show 13 views). A view draws into it, then copies the picture into its own 2D
 * canvas. Atoms are sphere impostors (exact ray-sphere, depth written), bonds instanced
 * cylinders, tubes meshes. Extracted from web_slides (tools/view3d/render.mjs). A lost context comes back by itself: the
 * views build their buffers again (generation).
 */

const COMMON = `
uniform mat3 uRot; uniform float uDist, uNear, uFar; uniform vec2 uFocal, uShift;
vec4 project(vec3 v) {
  float a = -(uFar + uNear) / (uFar - uNear); float b = -2.0 * uFar * uNear / (uFar - uNear);
  return vec4(v.x * uFocal.x - uShift.x * v.z, v.y * uFocal.y - uShift.y * v.z, a * v.z + b, -v.z);
}
vec3 toView(vec3 p) { vec3 v = uRot * p; v.z -= uDist; return v; }
`;
const SHADE = `
uniform vec3 uPal[24]; uniform vec3 uBg, uHlColor; uniform float uHl, uRadius, uFog;
vec3 tone(float pal, float sel, float fade) {
  vec3 c = uPal[int(pal + 0.5)];
  c = mix(c, uHlColor, uHl * sel);
  c = mix(c, uBg, 0.72 * uHl * (1.0 - sel));
  return mix(uBg, c, fade);
}
vec3 light(vec3 c, vec3 n, float z) {
  vec3 l = normalize(vec3(-0.35, 0.55, 1.0));
  float d = max(dot(n, l), 0.0);
  float s = pow(max(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0), 28.0);
  vec3 lit = c * (0.42 + 0.58 * d) + 0.18 * s * vec3(1.0);
  float f = clamp((-z - uDist) / uRadius, -1.0, 1.0) * 0.5 + 0.5;   // 0 in front, 1 behind
  return mix(lit, uBg, uFog * f * f);
}
float depthOf(float z) {
  float a = -(uFar + uNear) / (uFar - uNear); float b = -2.0 * uFar * uNear / (uFar - uNear);
  return ((a * z + b) / -z) * 0.5 + 0.5;
}
`;

const SPHERE_VS = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec3 center;
layout(location=2) in float radius;
layout(location=3) in vec3 look;   // palette, selected, fade
${COMMON}
uniform float uSize;
out vec3 vPoint; out vec3 vCenter; out float vR; flat out vec3 vLook;
void main() {
  vec3 c = toView(center); float r = radius * uSize;
  vec3 p = c + vec3(corner * r * 1.25, r);
  vPoint = p; vCenter = c; vR = r; vLook = look;
  gl_Position = project(p);
}`;
const SPHERE_FS = `#version 300 es
precision highp float;
in vec3 vPoint; in vec3 vCenter; in float vR; flat in vec3 vLook;
${COMMON}
${SHADE}
out vec4 frag;
void main() {
  vec3 d = normalize(vPoint);
  float b = dot(d, vCenter); float h = b * b - dot(vCenter, vCenter) + vR * vR;
  if (h < 0.0) discard;
  vec3 hit = d * (b - sqrt(h));
  vec3 n = (hit - vCenter) / vR;
  gl_FragDepth = depthOf(hit.z);
  frag = vec4(light(tone(vLook.x, vLook.y, vLook.z), n, hit.z), 1.0);
}`;

const BOND_VS = `#version 300 es
layout(location=0) in vec3 unit;   // cos, sin, along
layout(location=1) in vec3 a;
layout(location=2) in vec3 b;
layout(location=3) in vec3 look;
${COMMON}
uniform float uBond;
out vec3 vN; out float vZ; flat out vec3 vLook;
void main() {
  vec3 A = toView(a); vec3 B = toView(b); vec3 axis = B - A;
  vec3 t = normalize(axis);
  vec3 u = normalize(cross(t, abs(t.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
  vec3 v = cross(t, u);
  vec3 n = u * unit.x + v * unit.y;
  vec3 p = A + axis * unit.z + n * uBond;
  vN = n; vZ = p.z; vLook = look;
  gl_Position = project(p);
}`;
const MESH_VS = `#version 300 es
layout(location=0) in vec3 pos;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 look;
${COMMON}
out vec3 vN; out float vZ; flat out vec3 vLook;
void main() {
  vec3 p = toView(pos);
  vN = uRot * normal; vZ = p.z; vLook = look;
  gl_Position = project(p);
}`;
const LIT_FS = `#version 300 es
precision highp float;
in vec3 vN; in float vZ; flat in vec3 vLook;
${COMMON}
${SHADE}
out vec4 frag;
void main() {
  vec3 n = normalize(vN); if (!gl_FrontFacing && dot(n, vec3(0.0, 0.0, 1.0)) < 0.0) n = -n;
  frag = vec4(light(tone(vLook.x, vLook.y, vLook.z), n, vZ), 1.0);
}`;


let gl = null; let canvas = null; let programs = null; let generation = 0; let failed = false;
let cylinder = null; let quad = null;

function compile() {
  const make = (vs, fs) => {
    const p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([type, src]) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < count; i++) { const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  };
  programs = { sphere: make(SPHERE_VS, SPHERE_FS), bond: make(BOND_VS, LIT_FS), mesh: make(MESH_VS, LIT_FS) };
  quad = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  const sides = 8; const c = [];
  for (let s = 0; s <= sides; s++) { const a = 2 * Math.PI * s / sides; c.push(Math.cos(a), Math.sin(a), 0, Math.cos(a), Math.sin(a), 1); }
  cylinder = { buf: buffer(new Float32Array(c)), count: 2 * (sides + 1) };
}

/** The shared context (null where there is no WebGL2). */
function context() {
  if (gl || failed) return gl;
  // A canvas of the page, not an OffscreenCanvas: Firefox reads an OffscreenCanvas's ImageBitmap back
  // (measured in Zen: 24 ms a view against 0.01 ms for drawImage of this canvas; Chrome is fast with both).
  canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false, failIfMajorPerformanceCaveat: false });
  if (!gl) { failed = true; return null; }
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); });
  canvas.addEventListener('webglcontextrestored', () => { generation += 1; compile(); });
  try { compile(); } catch (error) { console.error('3D view:', error); gl = null; failed = true; }
  return gl;
}

const supported = () => !!context();
const lost = () => !gl || gl.isContextLost();
const gen = () => generation;

function buffer(data, target) {
  const b = gl.createBuffer(); gl.bindBuffer(target || gl.ARRAY_BUFFER, b); gl.bufferData(target || gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b;
}
function attrib(loc, buf, size, divisor = 0) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(loc, divisor);
}

/**
 * A drawable on the GPU. `look` (palette, selected, fade per vertex or instance) changes
 * often (highlights, colors by script): update(look) writes it again; positions likewise.
 */
function upload(shape, look) {
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const item = { kind: shape.kind, vao, count: shape.count, gen: generation, bufs: [] };
  const own = (data, target) => { const b = buffer(data, target); item.bufs.push(b); return b; };
  if (shape.kind === 'sphere') {
    attrib(0, quad, 2);
    item.pos = own(shape.center); attrib(1, item.pos, 3, 1);
    attrib(2, own(shape.radius), 1, 1);
    item.look = own(look); attrib(3, item.look, 3, 1);
  } else if (shape.kind === 'bond') {
    attrib(0, cylinder.buf, 3);
    item.a = own(shape.a); attrib(1, item.a, 3, 1);
    item.b = own(shape.b); attrib(2, item.b, 3, 1);
    item.look = own(look); attrib(3, item.look, 3, 1);
  } else if (shape.kind === 'mesh') {
    attrib(0, own(shape.pos), 3); attrib(1, own(shape.nor), 3);
    item.look = own(look); attrib(2, item.look, 3);
    own(shape.idx, gl.ELEMENT_ARRAY_BUFFER);
  }
  gl.bindVertexArray(null);
  return item;
}

function update(item, name, data) {
  gl.bindBuffer(gl.ARRAY_BUFFER, item[name]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
}

function release(item) {
  if (!gl || item.gen !== generation) return;
  item.bufs.forEach(b => gl.deleteBuffer(b)); gl.deleteVertexArray(item.vao);
}

/**
 * Draws `items` for a camera into the 2D canvas `target` (its pixel size).
 * cam: { rot (mat3, column-major), radius, zoom }; look: { pal (vec3 x n), bg, hl, hlColor,
 * bond, fog }.
 */
function draw(target, items, cam, look) {
  const w = target.width; const h = target.height;
  // The size this view needs, also smaller: Firefox's drawImage costs by the whole canvas (a 2240 x 1240 one left
  // by a large view took 14 ms to give a 400 x 400 view its picture). Views of a slide mostly share one size.
  if (canvas.width < w || canvas.height < h || canvas.width * canvas.height > 2 * w * h) { canvas.width = w; canvas.height = h; }
  const H = canvas.height;
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0); gl.clearDepth(1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
  const s = Math.min(w, h); const f = 1 / Math.tan(15 * Math.PI / 180) * cam.zoom;
  const R = cam.radius || 1; const dist = cam.distance || R / Math.sin(15 * Math.PI / 180) * 1.02; // distance: a camera at a fixed distance
  const E = Math.max(R, cam.extent || R) * 1.05 + 2; // every atom between the planes, also a far one
  const near = Math.max(0.1, dist - E); const far = dist + E;
  items.forEach(item => {
    if (item.gen !== generation || !item.count) return;
    const pr = programs[item.kind]; gl.useProgram(pr.p); const u = pr.u;
    gl.uniformMatrix3fv(u.uRot, false, cam.rot);
    gl.uniform1f(u.uDist, dist); gl.uniform1f(u.uNear, near); gl.uniform1f(u.uFar, far);
    gl.uniform2f(u.uFocal, f * s / w, f * s / h); gl.uniform2fv(u.uShift, cam.shift || [0, 0]);
    gl.uniform3fv(u.uBg, look.bg); gl.uniform1f(u.uRadius, R); gl.uniform1f(u.uFog, look.fog);
    if (u.uPal) { gl.uniform3fv(u.uPal, look.pal); gl.uniform3fv(u.uHlColor, look.hlColor); gl.uniform1f(u.uHl, look.hl); }
    gl.bindVertexArray(item.vao);
    if (item.kind === 'sphere') { gl.uniform1f(u.uSize, 1); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, item.count); }
    else if (item.kind === 'bond') { gl.uniform1f(u.uBond, look.bond); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, cylinder.count, item.count); }
    else gl.drawElements(gl.TRIANGLES, item.count, gl.UNSIGNED_INT, 0);
  });
  gl.bindVertexArray(null);
  const ctx = target.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(canvas, 0, H - h, w, h, 0, 0, w, h);
  return { dist, near, far, focal: [f * s / w, f * s / h], shift: cam.shift || [0, 0] };
}

/** Where a point of the data lands on the target (pixels), its view depth and scale. */
function projector(target, cam, frame) {
  const w = target.width; const h = target.height; const r = cam.rot;
  return p => {
    const x = r[0] * p[0] + r[3] * p[1] + r[6] * p[2];
    const y = r[1] * p[0] + r[4] * p[1] + r[7] * p[2];
    const z = r[2] * p[0] + r[5] * p[1] + r[8] * p[2] - frame.dist;
    const k = 1 / -z;
    return [w / 2 + (x * frame.focal[0] * k + frame.shift[0]) * w / 2, h / 2 - (y * frame.focal[1] * k + frame.shift[1]) * h / 2, z + frame.dist, frame.focal[1] * k * h / 2];
  };
}
return { context, lost, gen, upload, update, release, draw, projector };
})();

/* ================================================================== the views */

const now = () => performance.now();
const SPIN_HOLD_MS = 2500;      // idle spin resumes this long after a drag
const DRAG = 0.008;             // radians per CSS pixel
const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const ease = x => x * x * x * (x * (x * 6 - 15) + 10); // smootherstep

/* ---------------------------------------------------------------- quaternions */

const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qaxis = (x, y, z, angle) => { const s = Math.sin(angle / 2); return [x * s, y * s, z * s, Math.cos(angle / 2)]; };
const qnorm = q => { const l = Math.hypot(...q) || 1; return q.map(v => v / l); };
function qslerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) { b = b.map(v => -v); d = -d; }
  if (d > 0.9995) return qnorm(a.map((v, i) => v + (b[i] - v) * t));
  const th = Math.acos(d); const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s; const wb = Math.sin(t * th) / s;
  return a.map((v, i) => v * wa + b[i] * wb);
}
function qmat(q) { // column-major mat3
  const [x, y, z, w] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)];
}
/** data-turn "y,x" in degrees: about the vertical axis, then tilted. */
const turnOf = ([y, x]) => qmul(qaxis(1, 0, 0, x * Math.PI / 180), qaxis(0, 1, 0, y * Math.PI / 180));

/* ---------------------------------------------------------------- colors */

function rgb(text) {
  const m = /rgba?\(([^)]+)\)/.exec(text);
  if (m) { const p = m[1].split(/[ ,/]+/).map(Number); return [p[0] / 255, p[1] / 255, p[2] / 255]; }
  const h = /^#([0-9a-f]{6})$/i.exec(String(text).trim());
  if (h) { const n = parseInt(h[1], 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }
  return [0.5, 0.5, 0.5];
}
// A custom property's color as the page shows it (any CSS color, var() included).
function role(el, name) {
  const value = getComputedStyle(el).getPropertyValue(name).trim();
  if (!value) return [0.5, 0.5, 0.5];
  if (/^#[0-9a-f]{6}$/i.test(value)) return rgb(value);
  const probe = document.createElement('i'); probe.style.color = value; el.appendChild(probe);
  const out = rgb(getComputedStyle(probe).color); probe.remove(); return out;
}

/* ---------------------------------------------------------------- files, shared by views */

const files = new Map();
function load(src) {
  if (!files.has(src)) {
    files.set(src, fetch(src)
      .then(r => { if (!r.ok) throw new Error(`${src}: HTTP ${r.status}`); return r.arrayBuffer(); })
      .then(b => read(src, new Uint8Array(b))));
  }
  return files.get(src);
}

/* ---------------------------------------------------------------- one view */

const views = new Set();
let frame = 0;

function parseSpec(el) {
  const d = el.dataset; const spec = {};
  if (d.style !== undefined) spec.style = d.style;
  if (d.turn !== undefined) spec.turn = d.turn.split(/[\s,]+/).map(Number);
  if (d.zoom !== undefined) spec.zoom = Number(d.zoom);
  if (d.spin !== undefined) spec.spin = Number(d.spin);
  if (d.highlight !== undefined) spec.highlight = d.highlight;
  return spec;
}

/** Style text "cartoon,spacefill:ligand" -> [{ rep, sel }]. */
function reps(style) {
  const REPS = ['cartoon', 'trace', 'ball-and-stick', 'spacefill', 'none'];
  return String(style || 'cartoon').split(',').map(s => s.trim()).filter(Boolean).map(s => {
    const k = s.indexOf(':'); const rep = (k < 0 ? s : s.slice(0, k)).trim();
    const sel = k < 0 ? (rep === 'cartoon' || rep === 'trace' ? 'polymer' : 'all') : s.slice(k + 1).trim();
    if (!REPS.includes(rep)) throw new Error(`mol_viewer: style "${rep}"? (${REPS.join(', ')})`);
    return { rep, sel };
  });
}

class View {
  constructor(el, options = {}) {
    this.el = el;
    this.options = options;
    this.canvas = el.querySelector(':scope > canvas') || el.appendChild(document.createElement('canvas'));
    this.items = []; this.drawers = [];
    this.highlightMask = null;
    this.q = turnOf([20, -12]); this.zoom = 1; this.spinAngle = 0; this.spinRate = 0;
    this.anim = null; this.hl = 0; this.hlTo = 0;
    this.drag = null; this.heldUntil = 0; this.hover = false; this.focus = false; this.onScreen = false;
    this.dirty = true; this.ready = false; this.lastSpec = null;
    this.promise = this.start().catch(error => {
      this.error = error; console.error(error);
      el.classList.add('mol-error'); el.dataset.error = String(error.message || error);
    });
    views.add(this);
  }

  async start() {
    const o = this.options;
    this.data = o.data || await load(o.src || this.el.dataset.src);
    this.S = structure(this.data, o.origin);
    if (!GL.context()) throw new Error('mol_viewer: this browser has no WebGL2');
    this.listen();
    const labels = [...this.el.querySelectorAll(':scope > .mol-label')];
    if (labels.length) this.labels(labels);
    this.apply(false);
    this.ready = true;
    this.draw();
    this.el.classList.add('mol-live');
  }

  /* ---- spec: options, then the element's data- attributes, then script overrides */
  spec() {
    const o = this.options;
    return Object.assign({ style: o.style, turn: o.turn || [20, -12], zoom: o.zoom || 1, spin: o.spin !== undefined ? o.spin : 0.15, highlight: o.highlight || '' },
      parseSpec(this.el), this.override || {});
  }

  /** Representations, highlight, camera (eased) of the spec now. */
  apply(animate) {
    const s = this.spec(); const last = this.lastSpec || {};
    if (!this.shapes || s.style !== last.style) this.build(s.style);
    if (s.highlight !== last.highlight) {
      this.highlightMask = s.highlight ? select(this.S, s.highlight) : null;
      this.hlTo = this.highlightMask ? 1 : 0;
      this.looks();
      if (!animate) this.hl = this.hlTo;
    }
    if (JSON.stringify([s.turn, s.zoom]) !== JSON.stringify([last.turn, last.zoom])) this.moveTo(turnOf(s.turn), s.zoom, animate && this.lastSpec);
    this.spinRate = s.spin;
    this.lastSpec = s;
    this.dirty = true; kick();
  }

  /** Eases the camera to an orientation and zoom; drag and spin start again from there. */
  moveTo(q, zoom, animate) {
    const ms = !animate || reduced() ? 0 : 900;
    const from = this.shown();
    this.spinAngle = 0;
    if (!ms) { this.q = q; this.zoom = zoom; this.anim = null; return; }
    this.anim = { from, fromZoom: this.zoom, to: q, toZoom: zoom, t0: now(), ms };
    this.q = q; this.zoom = zoom;
  }

  /* ---- representations */
  build(style) {
    this.items.forEach(GL.release); this.items = [];
    this.shapes = [];
    const S = this.S;
    reps(style).forEach(({ rep, sel }) => {
      if (rep === 'none') return;
      const mask = select(S, sel);
      if (rep === 'spacefill') this.shapes.push(Object.assign({ kind: 'sphere' }, G.spheres(S, mask, 1, this.options.atomSize)));
      else if (rep === 'ball-and-stick') { this.shapes.push(Object.assign({ kind: 'sphere' }, G.spheres(S, mask, 0))); this.shapes.push(Object.assign({ kind: 'bond' }, G.bonds(S, mask))); }
      else this.shapes.push(Object.assign({ kind: 'mesh' }, G.tubes(S, mask, rep)));
    });
    this.upload();
  }
  upload() {
    this.items.forEach(GL.release);
    this.items = this.shapes.map(shape => GL.upload(shape, this.lookOf(shape)));
    this.gen = GL.gen();
  }
  /** palette, selected, fade per vertex or instance of a shape. */
  lookOf(shape) {
    const n = shape.kind === 'mesh' ? shape.pal.length : shape.count; const out = new Float32Array(3 * n);
    const sel = this.highlightMask;
    for (let k = 0; k < n; k++) { out[3 * k] = shape.pal[k]; out[3 * k + 1] = sel ? sel[shape.atom[k]] : 0; out[3 * k + 2] = 1; }
    return out;
  }
  looks() {
    if (!this.items.length || this.gen !== GL.gen()) return;
    this.shapes.forEach((shape, k) => GL.update(this.items[k], 'look', this.lookOf(shape)));
    this.dirty = true;
  }

  /* ---- the palette, from the CSS custom properties of the view */
  palette() {
    const el = this.el;
    const pal = new Float32Array(72);
    G.ROLES.forEach((name, i) => pal.set(role(el, name), 3 * i));
    this.pal = { pal, hlColor: role(el, '--mol-highlight'), bg: role(el, '--mol-bg') };
  }

  /* ---- camera */
  spun() { return qmul(qaxis(0, 1, 0, this.spinAngle), this.q); }
  shown() {
    if (this.anim) {
      const a = this.anim; const t = Math.min(1, (now() - a.t0) / a.ms);
      return qslerp(a.from, qmul(qaxis(0, 1, 0, this.spinAngle), a.to), ease(t));
    }
    return this.spun();
  }
  shownZoom() {
    if (this.anim) { const a = this.anim; const t = Math.min(1, (now() - a.t0) / a.ms); return a.fromZoom + (a.toZoom - a.fromZoom) * ease(t); }
    return this.zoom;
  }

  /** May it spin now? Not while touched, hovered, focused, off screen or with reduced motion. */
  spins() {
    if (!this.spinRate || reduced() || this.drag || this.hover || this.focus || now() < this.heldUntil) return false;
    return this.onScreen && document.visibilityState !== 'hidden';
  }

  /** One frame: true while it moves. */
  tick(dt) {
    if (!this.ready) return false;
    let moving = false;
    if (this.anim) { if (now() - this.anim.t0 >= this.anim.ms) this.anim = null; moving = true; }
    if (this.spins()) { this.spinAngle += this.spinRate * dt; moving = true; }
    if (Math.abs(this.hl - this.hlTo) > 1e-3) {
      this.hl = reduced() ? this.hlTo : this.hl + Math.sign(this.hlTo - this.hl) * Math.min(Math.abs(this.hlTo - this.hl), dt / 0.5);
      moving = true;
    }
    if ((moving || this.dirty) && this.onScreen) this.draw();
    return moving && this.onScreen;
  }

  /* ---- input */
  listen() {
    const c = this.canvas;
    new IntersectionObserver(([e]) => { this.onScreen = e.isIntersecting; kick(); }).observe(this.el);
    new ResizeObserver(() => { this.dirty = true; kick(); }).observe(this.el);
    c.addEventListener('pointerenter', () => { this.hover = true; });
    c.addEventListener('pointerleave', () => { this.hover = false; kick(); });
    this.el.addEventListener('focusin', () => { this.focus = true; });
    this.el.addEventListener('focusout', () => { this.focus = false; kick(); });
    c.addEventListener('pointerdown', event => {
      if (event.button) return;
      try { c.setPointerCapture(event.pointerId); } catch (error) { /* a synthetic pointer */ }
      this.q = this.anim ? this.shown() : this.spun(); this.anim = null; this.spinAngle = 0;
      this.drag = { id: event.pointerId, x0: event.clientX, y0: event.clientY, from: this.q };
      this.el.classList.add('mol-dragging');
      event.preventDefault();
    });
    c.addEventListener('pointermove', event => {
      const d = this.drag; if (!d || d.id !== event.pointerId) return;
      const dx = event.clientX - d.x0; const dy = event.clientY - d.y0;
      this.q = qnorm(qmul(qmul(qaxis(1, 0, 0, dy * DRAG), qaxis(0, 1, 0, dx * DRAG)), d.from));
      this.dirty = true; kick();
    });
    const up = event => {
      const d = this.drag; if (!d || d.id !== event.pointerId) return;
      this.drag = null; this.heldUntil = now() + SPIN_HOLD_MS;
      this.el.classList.remove('mol-dragging'); kick();
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  }

  /* ---- drawing */
  draw() {
    if (!this.ready || GL.lost()) return;
    if (this.gen !== GL.gen()) { this.upload(); this.pal = null; }
    if (!this.pal) this.palette();
    const c = this.canvas;
    const w = this.el.offsetWidth; const h = this.el.offsetHeight;
    if (!w || !h) return;
    const q = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const W = Math.round(w * q); const H = Math.round(h * q);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const S = this.S; const o = this.options;
    const cam = { rot: qmat(this.shown()), radius: S.radius, extent: S.extent, zoom: this.shownZoom(), shift: o.shift || [0, 0] };
    const look = Object.assign({ hl: this.hl, fog: o.fog !== undefined ? o.fog : 0.45, bond: o.bond || 0.24 }, this.pal);
    const frameInfo = GL.draw(c, this.items, cam, look);
    if (this.drawers.length) {
      const project = GL.projector(c, cam, frameInfo); const ctx = c.getContext('2d');
      this.drawers.forEach(fn => { try { ctx.save(); fn(ctx, project, this); ctx.restore(); } catch (error) { console.error(error); } });
    }
    this.dirty = false;
  }

  /* ---- labels: callouts with a leader to a part of the molecule */

  /**
   * <span class="mol-label" data-at="A:20-30" data-color="--mol-ligand"> children of the view, or
   * { at, text, color } from a script. A label sits outside its part, away from the molecule's
   * centre, inside the view; its leader starts in the part.
   */
  labels(list) {
    const S = this.S;
    this.labelList = (list || []).map(item => {
      const node = item.nodeType === 1 ? item : null;
      const at = node ? node.dataset.at : item.at; const text = node ? node.textContent.trim() : String(item.text || '');
      const mask = select(S, at || 'all');
      const atoms = []; for (let i = 0; i < S.n; i++) if (mask[i]) atoms.push(i);
      return { node, text, atoms, color: (node ? node.dataset.color : item.color) || '--mol-label' };
    }).filter(l => l.atoms.length && l.text);
    if (!this.labelDrawer) { this.labelDrawer = (ctx, project) => this.drawLabels(ctx, project); this.drawers.push(this.labelDrawer); }
    this.dirty = true; kick();
    return this;
  }

  drawLabels(ctx, project) {
    const list = this.labelList || []; if (!list.length) return;
    const S = this.S; const c = this.canvas; const k = c.width / (this.el.offsetWidth || c.width); // canvas pixels per CSS pixel
    const style = getComputedStyle(list[0].node || this.el);
    const size = (parseFloat(style.fontSize) || 14) * k;
    ctx.font = `${style.fontWeight || 600} ${size}px ${style.fontFamily || 'sans-serif'}`;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const centre = project([0, 0, 0]);
    const ink = rgb(getComputedStyle(this.el).color); const page = this.pal ? this.pal.bg : [1, 1, 1];
    const css = (v, a = 1) => `rgba(${Math.round(v[0] * 255)},${Math.round(v[1] * 255)},${Math.round(v[2] * 255)},${a})`;
    list.forEach(l => {
      // where the part is on the view: its centre, and how far most of it reaches
      const pts = l.atoms.map(i => project([S.pos[3 * i], S.pos[3 * i + 1], S.pos[3 * i + 2]]));
      const mid = [0, 1].map(j => pts.reduce((t, p) => t + p[j], 0) / pts.length);
      const reach = pts.map(p => Math.hypot(p[0] - mid[0], p[1] - mid[1])).sort((a, b) => a - b)[Math.floor(0.7 * (pts.length - 1))] || 0;
      let dx = mid[0] - centre[0]; let dy = mid[1] - centre[1]; const len = Math.hypot(dx, dy);
      if (len < 1) { dx = 0.7; dy = -0.7; } else { dx /= len; dy /= len; }
      const w = ctx.measureText(l.text).width + 1.4 * size; const h = 1.7 * size; const pad = 6 * k;
      const lx = Math.min(c.width - w / 2 - pad, Math.max(w / 2 + pad, mid[0] + dx * (reach + 24 * k + w / 2)));
      const ly = Math.min(c.height - h / 2 - pad, Math.max(h / 2 + pad, mid[1] + dy * (reach + 24 * k + h / 2)));
      const sx = mid[0] + dx * reach * 0.4; const sy = mid[1] + dy * reach * 0.4; // the leader starts inside the part
      const color = role(this.el, l.color);
      ctx.strokeStyle = css(color); ctx.lineWidth = 1.5 * k;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(lx, ly); ctx.stroke();
      ctx.beginPath(); ctx.arc(sx, sy, 3 * k, 0, 2 * Math.PI); ctx.fillStyle = css(color); ctx.fill();
      ctx.lineWidth = 1.2 * k; ctx.strokeStyle = css(page); ctx.stroke();
      ctx.beginPath(); ctx.roundRect(lx - w / 2, ly - h / 2, w, h, h / 2);
      ctx.fillStyle = css(page, 0.94); ctx.fill(); ctx.lineWidth = 1.5 * k; ctx.strokeStyle = css(color); ctx.stroke();
      ctx.fillStyle = css(ink); ctx.fillText(l.text, lx - w / 2 + 0.7 * size, ly + size * 0.04);
    });
  }

  /* ---- for scripts (MolViewer.mount(el).style(...)) */
  style(text) { this.override = Object.assign(this.override || {}, { style: text }); this.apply(false); return this; }
  highlight(sel) { this.override = Object.assign(this.override || {}, { highlight: sel || '' }); this.apply(true); return this; }
  camera(c) { this.override = Object.assign(this.override || {}, c.turn ? { turn: c.turn } : {}, c.zoom ? { zoom: c.zoom } : {}); this.apply(c.animate !== false); return this; }
  destroy() { views.delete(this); this.items.forEach(GL.release); this.items = []; }
}

/* ---------------------------------------------------------------- the loop */

let last = 0;
function loop(t) {
  frame = 0;
  const dt = last ? Math.min(1, (t - last) / 1000) : 0; last = t;
  let moving = false;
  views.forEach(v => { try { if (v.tick(dt)) moving = true; } catch (error) { console.error(error); } });
  if (moving && !frame) frame = requestAnimationFrame(loop); else if (!moving && !frame) last = 0;
}
function kick() { if (!frame) frame = requestAnimationFrame(loop); }

// A theme switch (al-folio sets data-theme on <html>) changes the colors.
new MutationObserver(() => { views.forEach(v => { v.pal = null; v.dirty = true; }); kick(); })
  .observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
document.addEventListener('visibilitychange', kick);
if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { views.forEach(v => { v.pal = null; v.dirty = true; }); kick(); });

/* ---------------------------------------------------------------- the API */

const byEl = new WeakMap();
/** The view of an element, made on first call. options: src, data, style, turn, zoom, spin, highlight, atomSize, fog, bond, shift, origin. */
function mount(el, options) {
  let v = byEl.get(el);
  if (!v) { v = new View(el, options || {}); byEl.set(el, v); }
  return v;
}
window.MolViewer = { mount, ready: () => Promise.all([...views].map(v => v.promise)), read, select };

const auto = () => document.querySelectorAll('.mol-viewer').forEach(el => mount(el));
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else auto();
})();
