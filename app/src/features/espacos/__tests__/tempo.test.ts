import { describe, expect, it } from "vitest";
import { avanca, fracaoDe, histograma, JANELAS, tempoEm } from "../tempo";

const j = { de: 1000, ate: 5000 };

describe("fracaoDe / tempoEm", () => {
  it("o começo é 0 e o fim é 1", () => {
    expect(fracaoDe(1000, j)).toBe(0);
    expect(fracaoDe(5000, j)).toBe(1);
    expect(fracaoDe(3000, j)).toBeCloseTo(0.5);
  });

  it("fora da janela fica preso na borda", () => {
    expect(fracaoDe(0, j)).toBe(0);
    expect(fracaoDe(9999, j)).toBe(1);
  });

  it("janela de duração zero não divide por zero", () => {
    expect(fracaoDe(5, { de: 5, ate: 5 })).toBe(0);
  });

  it("tempoEm é o caminho de volta", () => {
    expect(tempoEm(0.5, j)).toBe(3000);
    expect(tempoEm(fracaoDe(2500, j), j)).toBe(2500);
  });
});

describe("avanca", () => {
  it("anda o tempo real vezes a velocidade", () => {
    // Janela larga de propósito: aqui o que importa é a conta, não o limite.
    const largo = { de: 0, ate: 1_000_000 };
    expect(avanca(1000, largo, 60, 100)).toBe(1000 + 60 * 100);
  });

  // Chegar no fim e continuar andando sairia da janela e sumiria com tudo.
  it("para no fim da janela", () => {
    expect(avanca(4990, j, 60, 1000)).toBe(5000);
  });

  it("velocidade zero não anda", () => {
    expect(avanca(2000, j, 0, 500)).toBe(2000);
  });
});

describe("histograma", () => {
  const marcas = [1000, 1100, 1200, 4000, 4900];

  it("conta os eventos em cada balde", () => {
    const h = histograma(marcas, j, 4);
    expect(h).toHaveLength(4);
    expect(h.reduce((s, v) => s + v, 0)).toBe(marcas.length);
    expect(h[0]).toBe(3);
  });

  it("marca fora da janela não entra", () => {
    expect(histograma([0, 99999], j, 4).reduce((s, v) => s + v, 0)).toBe(0);
  });

  it("sem marca nenhuma volta tudo zero", () => {
    expect(histograma([], j, 3)).toEqual([0, 0, 0]);
  });
});

describe("JANELAS", () => {
  it("tem os atalhos do painel de referência", () => {
    expect(JANELAS.map((x) => x.rotulo)).toEqual(["1 h", "6 h", "24 h", "7 d", "Tudo"]);
  });

  it("`Tudo` não corta nada", () => {
    expect(JANELAS[JANELAS.length - 1].ms).toBeNull();
  });
});
