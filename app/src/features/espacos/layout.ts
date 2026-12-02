// Três algoritmos sobre o mesmo grafo, como no Neo4j Browser. Puro: sem DOM e
// sem React, então dá para testar sobreposição de verdade.
// A altura de cada nó é MEDIDA pela tela e entregue aqui. Altura chutada é o
// que faz um card crescido entrar por cima do de baixo.

export interface NoLayout {
  id: string;
  /** `null` na raiz. */
  pai: string | null;
  largura: number;
  altura: number;
}

export interface Ponto { x: number; y: number }
export interface Corpo extends Ponto { vx: number; vy: number }

/** Folga entre irmãos e entre níveis. */
export const VAO_X = 26;
export const VAO_Y = 56;

function filhosPorPai(nos: NoLayout[]): Map<string | null, NoLayout[]> {
  const m = new Map<string | null, NoLayout[]>();
  for (const n of nos) {
    const lista = m.get(n.pai) ?? [];
    lista.push(n);
    m.set(n.pai, lista);
  }
  return m;
}

function profundidades(nos: NoLayout[]): Map<string, number> {
  const porId = new Map(nos.map((n) => [n.id, n]));
  const prof = new Map<string, number>();
  const calcula = (id: string, vistos = new Set<string>()): number => {
    const feito = prof.get(id);
    if (feito !== undefined) return feito;
    const n = porId.get(id);
    // Ciclo ou pai que sumiu: trata como raiz em vez de girar para sempre.
    if (!n || !n.pai || vistos.has(id)) { prof.set(id, 0); return 0; }
    vistos.add(id);
    const d = calcula(n.pai, vistos) + 1;
    prof.set(id, d);
    return d;
  };
  for (const n of nos) calcula(n.id);
  return prof;
}

/** Árvore: o pai centrado sobre os filhos, cada nível na altura do mais alto. */
export function layoutArvore(nos: NoLayout[]): Map<string, Ponto> {
  const p = new Map<string, Ponto>();
  if (nos.length === 0) return p;

  const filhos = filhosPorPai(nos);
  const prof = profundidades(nos);

  // Y de cada nível: soma das alturas máximas dos níveis acima.
  const alturaDoNivel = new Map<number, number>();
  for (const n of nos) {
    const d = prof.get(n.id) ?? 0;
    alturaDoNivel.set(d, Math.max(alturaDoNivel.get(d) ?? 0, n.altura));
  }
  const yDoNivel = new Map<number, number>();
  let y = 0;
  for (const d of [...alturaDoNivel.keys()].sort((a, b) => a - b)) {
    yDoNivel.set(d, y);
    y += alturaDoNivel.get(d)! + VAO_Y;
  }

  const largura = (n: NoLayout): number => {
    const f = filhos.get(n.id) ?? [];
    if (f.length === 0) return n.largura;
    const soma = f.reduce((s, c) => s + largura(c), 0) + (f.length - 1) * VAO_X;
    return Math.max(n.largura, soma);
  };

  const coloca = (n: NoLayout, x: number): void => {
    const total = largura(n);
    p.set(n.id, { x: x + (total - n.largura) / 2, y: yDoNivel.get(prof.get(n.id) ?? 0) ?? 0 });
    const f = filhos.get(n.id) ?? [];
    if (f.length === 0) return;
    const larguras = f.map(largura);
    const juntos = larguras.reduce((s, v) => s + v, 0) + (f.length - 1) * VAO_X;
    let cx = x + (total - juntos) / 2;
    f.forEach((c, i) => { coloca(c, cx); cx += larguras[i] + VAO_X; });
  };

  let x = 0;
  for (const raiz of filhos.get(null) ?? []) {
    coloca(raiz, x);
    x += largura(raiz) + VAO_X;
  }
  return p;
}

/** Radial: raiz no centro, um anel por nível. Anel abre com a lotação. */
export function layoutRadial(nos: NoLayout[]): Map<string, Ponto> {
  const p = new Map<string, Ponto>();
  const prof = profundidades(nos);
  const porNivel = new Map<number, NoLayout[]>();
  for (const n of nos) {
    const d = prof.get(n.id) ?? 0;
    (porNivel.get(d) ?? porNivel.set(d, []).get(d)!).push(n);
  }
  for (const [d, lista] of porNivel) {
    if (d === 0 && lista.length === 1) { p.set(lista[0].id, { x: 0, y: 0 }); continue; }
    const larguraMedia = lista.reduce((s, n) => s + n.largura, 0) / lista.length;
    // O raio cresce com o nível e com quantos têm de caber sem se encostar.
    const raio = Math.max(d * 320, (lista.length * (larguraMedia + VAO_X)) / (2 * Math.PI));
    lista.forEach((n, i) => {
      const a = (i / lista.length) * Math.PI * 2 - Math.PI / 2;
      p.set(n.id, { x: Math.cos(a) * raio, y: Math.sin(a) * raio });
    });
  }
  return p;
}

const REPULSAO = 19000;
const ALVO_LIGADO = 240;
const ATRITO = 0.82;

/** Posição inicial da simulação. Reaproveita onde o nó já estava. */
export function semente(nos: NoLayout[], anterior?: Map<string, Ponto>): Map<string, Corpo> {
  const p = new Map<string, Corpo>();
  nos.forEach((n, i) => {
    const v = anterior?.get(n.id);
    const a = (i / Math.max(1, nos.length)) * Math.PI * 2;
    p.set(n.id, v
      ? { x: v.x, y: v.y, vx: 0, vy: 0 }
      : { x: Math.cos(a) * 320, y: Math.sin(a) * 260, vx: 0, vy: 0 });
  });
  return p;
}

/**
 * Um passo da física. `alfa` é a temperatura: ela cai sozinha até a simulação
 * parar. Parada, não custa nada — simulação eterna é CPU queimada.
 */
export function passoForca(
  nos: NoLayout[], p: Map<string, Corpo>, alfa: number, presos: Set<string> = new Set(),
): number {
  if (alfa <= 0) return 0;
  for (const a of nos) {
    const A = p.get(a.id);
    if (!A) continue;
    for (const b of nos) {
      if (a.id === b.id) continue;
      const B = p.get(b.id);
      if (!B) continue;
      let dx = B.x - A.x, dy = B.y - A.y;
      const d = Math.hypot(dx, dy) || 1;
      dx /= d; dy /= d;
      const rep = REPULSAO / (d * d);
      B.vx += dx * rep; B.vy += dy * rep;
      A.vx -= dx * rep; A.vy -= dy * rep;
      // Empurrão duro de perto: é o que impede um card de entrar no outro.
      const minimo = Math.max(a.largura, b.largura) + VAO_X;
      if (d < minimo) {
        const e = (minimo - d) * 0.45;
        B.vx += dx * e; B.vy += dy * e;
        A.vx -= dx * e; A.vy -= dy * e;
      }
      if (a.pai === b.id || b.pai === a.id) {
        const f = (d - ALVO_LIGADO) * 0.010;
        B.vx -= dx * f; B.vy -= dy * f;
        A.vx += dx * f; A.vy += dy * f;
      }
    }
  }
  let mexeu = 0;
  for (const n of nos) {
    const P = p.get(n.id);
    if (!P) continue;
    if (presos.has(n.id)) { P.vx = 0; P.vy = 0; continue; }
    P.vx *= ATRITO; P.vy *= ATRITO;
    P.x += P.vx * alfa; P.y += P.vy * alfa;
    mexeu += Math.abs(P.vx) + Math.abs(P.vy);
  }
  return mexeu;
}

export interface Enquadramento { zoom: number; panX: number; panY: number }

/** Põe tudo na tela. Nunca amplia além de 1: card borrado não ajuda ninguém. */
export function enquadrar(
  p: Map<string, Ponto>, nos: NoLayout[], larguraTela: number, alturaTela: number, folga = 90,
): Enquadramento {
  if (p.size === 0) return { zoom: 1, panX: 0, panY: 0 };
  const porId = new Map(nos.map((n) => [n.id, n]));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [id, v] of p) {
    const n = porId.get(id);
    minX = Math.min(minX, v.x);
    minY = Math.min(minY, v.y);
    maxX = Math.max(maxX, v.x + (n?.largura ?? 0));
    maxY = Math.max(maxY, v.y + (n?.altura ?? 0));
  }
  const larg = maxX - minX || 1;
  const alt = maxY - minY || 1;
  const zoom = Math.min(1, (larguraTela - folga) / larg, (alturaTela - folga) / alt);
  return {
    zoom,
    panX: (larguraTela - larg * zoom) / 2 - minX * zoom,
    panY: (alturaTela - alt * zoom) / 2 - minY * zoom,
  };
}
