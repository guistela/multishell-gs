import { describe, expect, it } from "vitest";
import { enquadrar, layoutArvore, layoutRadial, passoForca, semente, type NoLayout } from "../layout";

const no = (id: string, pai: string | null, altura = 100): NoLayout =>
  ({ id, pai, largura: 210, altura });

const arvore: NoLayout[] = [
  no("raiz", null),
  no("a", "raiz"), no("b", "raiz"),
  no("a1", "a"), no("a2", "a"),
];

describe("layoutArvore", () => {
  it("o pai fica acima dos filhos", () => {
    const p = layoutArvore(arvore);
    expect(p.get("raiz")!.y).toBeLessThan(p.get("a")!.y);
    expect(p.get("a")!.y).toBeLessThan(p.get("a1")!.y);
  });

  it("irmãos ficam lado a lado, sem se encostar", () => {
    const p = layoutArvore(arvore);
    const a1 = p.get("a1")!, a2 = p.get("a2")!;
    expect(a1.y).toBe(a2.y);
    expect(Math.abs(a2.x - a1.x)).toBeGreaterThanOrEqual(210);
  });

  // Altura fixa fazia o card que cresce entrar por cima do de baixo.
  it("card mais alto empurra o nível inteiro para baixo", () => {
    const normal = layoutArvore(arvore);
    const crescido = layoutArvore(arvore.map((n) => n.id === "a" ? { ...n, altura: 300 } : n));
    expect(crescido.get("a1")!.y).toBeGreaterThan(normal.get("a1")!.y);
  });

  it("o pai fica centrado sobre os filhos", () => {
    const p = layoutArvore(arvore);
    const meioFilhos = (p.get("a1")!.x + p.get("a2")!.x) / 2;
    expect(Math.abs(p.get("a")!.x - meioFilhos)).toBeLessThan(2);
  });

  it("nenhum par de nós do mesmo nível se sobrepõe", () => {
    const p = layoutArvore(arvore);
    for (const a of arvore) for (const b of arvore) {
      if (a.id === b.id) continue;
      const A = p.get(a.id)!, B = p.get(b.id)!;
      const colideX = Math.abs(A.x - B.x) < a.largura;
      const colideY = Math.abs(A.y - B.y) < Math.min(a.altura, b.altura);
      expect(colideX && colideY).toBe(false);
    }
  });

  it("lista vazia não quebra", () => {
    expect(layoutArvore([]).size).toBe(0);
  });
});

describe("layoutRadial", () => {
  it("a raiz fica no centro e os níveis em anéis", () => {
    const p = layoutRadial(arvore);
    expect(p.get("raiz")).toEqual({ x: 0, y: 0 });
    const r1 = Math.hypot(p.get("a")!.x, p.get("a")!.y);
    const r2 = Math.hypot(p.get("a1")!.x, p.get("a1")!.y);
    expect(r2).toBeGreaterThan(r1);
  });

  it("muitos irmãos abrem o anel em vez de se amontoar", () => {
    const muitos = [no("raiz", null), ...Array.from({ length: 20 }, (_, i) => no(`f${i}`, "raiz"))];
    const p = layoutRadial(muitos);
    const raio = Math.hypot(p.get("f0")!.x, p.get("f0")!.y);
    expect(raio).toBeGreaterThan(20 * 210 / (2 * Math.PI) * 0.9);
  });
});

describe("passoForca", () => {
  it("dois nós grudados se afastam", () => {
    const nos = [no("a", null), no("b", null)];
    const p = new Map([["a", { x: 0, y: 0, vx: 0, vy: 0 }], ["b", { x: 5, y: 0, vx: 0, vy: 0 }]]);
    for (let i = 0; i < 80; i++) passoForca(nos, p, 1);
    expect(Math.hypot(p.get("b")!.x - p.get("a")!.x, p.get("b")!.y - p.get("a")!.y)).toBeGreaterThan(210);
  });

  it("nó fixo não sai do lugar", () => {
    const nos = [no("a", null), no("b", null)];
    const p = new Map([["a", { x: 0, y: 0, vx: 0, vy: 0 }], ["b", { x: 5, y: 0, vx: 0, vy: 0 }]]);
    for (let i = 0; i < 40; i++) passoForca(nos, p, 1, new Set(["a"]));
    expect(p.get("a")).toMatchObject({ x: 0, y: 0 });
  });

  it("alfa zero congela tudo", () => {
    const nos = [no("a", null), no("b", null)];
    const p = new Map([["a", { x: 0, y: 0, vx: 0, vy: 0 }], ["b", { x: 5, y: 0, vx: 0, vy: 0 }]]);
    passoForca(nos, p, 0);
    expect(p.get("b")!.x).toBe(5);
  });

  it("semente dá posição a todo mundo e aproveita o que já existia", () => {
    const antes = new Map([["a", { x: 99, y: 88 }]]);
    const p = semente([no("a", null), no("b", null)], antes);
    expect(p.get("a")).toMatchObject({ x: 99, y: 88 });
    expect(p.get("b")).toBeTruthy();
  });
});

describe("enquadrar", () => {
  it("cabe tudo na tela, com folga", () => {
    const p = new Map([["a", { x: 0, y: 0 }], ["b", { x: 1000, y: 600 }]]);
    const v = enquadrar(p, [no("a", null), no("b", null)], 800, 500);
    expect(v.zoom).toBeLessThanOrEqual(1);
    expect(v.zoom).toBeGreaterThan(0);
  });

  it("nunca amplia além de 1: card borrado não ajuda ninguém", () => {
    const p = new Map([["a", { x: 0, y: 0 }]]);
    expect(enquadrar(p, [no("a", null)], 4000, 3000).zoom).toBe(1);
  });

  it("mapa vazio devolve o padrão", () => {
    expect(enquadrar(new Map(), [], 800, 600)).toEqual({ zoom: 1, panX: 0, panY: 0 });
  });
});
