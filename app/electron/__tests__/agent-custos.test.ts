import { describe, expect, it } from "vitest";
import { custoDe, extraiUso, PRECOS, somaCustos, type Uso } from "../agent-custos";

const linha = (over: Record<string, unknown> = {}) => JSON.stringify({
  type: "assistant", timestamp: "2026-12-01T10:00:00.000Z",
  message: {
    model: "claude-opus-5-5",
    usage: { input_tokens: 100, output_tokens: 200, cache_read_input_tokens: 5000,
             cache_creation_input_tokens: 1000, output_tokens_details: { thinking_tokens: 50 } },
    ...over,
  },
});

describe("extraiUso", () => {
  it("soma os quatro tipos de token e guarda o modelo", () => {
    const u = extraiUso(linha());
    expect(u).toEqual({
      modelo: "claude-opus-5-5", entrada: 100, saida: 200,
      cache_leitura: 5000, cache_escrita: 1000, pensamento: 50,
    });
  });

  it("linha sem usage não vira nada", () => {
    expect(extraiUso(JSON.stringify({ type: "assistant", message: { model: "x" } }))).toBeNull();
    expect(extraiUso("{quebrado")).toBeNull();
  });

  it("campo ausente conta zero, não quebra", () => {
    const u = extraiUso(JSON.stringify({ message: { model: "m", usage: { input_tokens: 7 } } }));
    expect(u).toMatchObject({ entrada: 7, saida: 0, cache_leitura: 0, cache_escrita: 0 });
  });
});

describe("custoDe", () => {
  const uso: Uso = { modelo: "claude-opus-5-5", entrada: 1_000_000, saida: 0,
    cache_leitura: 0, cache_escrita: 0, pensamento: 0 };

  it("cobra a entrada pelo preço do modelo", () => {
    expect(custoDe(uso, PRECOS)).toBeCloseTo(PRECOS["claude-opus-5-5"].entrada);
  });

  // Cache lido custa muito menos que entrada nova. É onde mora a economia.
  it("cache lido é mais barato que entrada", () => {
    const p = PRECOS["claude-opus-5-5"];
    expect(p.cache_leitura).toBeLessThan(p.entrada);
    const soCache = custoDe({ ...uso, entrada: 0, cache_leitura: 1_000_000 }, PRECOS);
    expect(soCache).toBeLessThan(custoDe(uso, PRECOS));
  });

  // Open source: modelo que eu não conheço não pode virar custo inventado.
  it("modelo desconhecido custa zero e não chuta", () => {
    expect(custoDe({ ...uso, modelo: "modelo-de-outro-provedor" }, PRECOS)).toBe(0);
  });

  it("tabela de preço pode ser trocada por quem usa", () => {
    const meu = { "meu-modelo": { entrada: 1, saida: 2, cache_leitura: 0.1, cache_escrita: 1.2 } };
    expect(custoDe({ ...uso, modelo: "meu-modelo" }, meu)).toBe(1);
  });
});

describe("somaCustos", () => {
  const u = (over: Partial<Uso> = {}): Uso => ({ modelo: "claude-opus-5-5", entrada: 10, saida: 20,
    cache_leitura: 30, cache_escrita: 0, pensamento: 0, ...over });

  it("junta vários usos num total só", () => {
    expect(somaCustos([u(), u()])).toMatchObject({ entrada: 20, saida: 40, cache_leitura: 60 });
  });

  it("o total traz quanto o cache economizou", () => {
    const t = somaCustos([u({ cache_leitura: 1_000_000 })]);
    const p = PRECOS["claude-opus-5-5"];
    expect(t.economia_cache).toBeCloseTo(1_000_000 * (p.entrada - p.cache_leitura) / 1_000_000, 6);
  });

  it("lista vazia dá tudo zero", () => {
    expect(somaCustos([])).toMatchObject({ entrada: 0, saida: 0, custo: 0, economia_cache: 0 });
  });

  it("modelos misturados somam cada um pelo seu preço", () => {
    const t = somaCustos([u(), u({ modelo: "desconhecido" })]);
    expect(t.custo).toBeGreaterThan(0);
    expect(t.por_modelo["desconhecido"].custo).toBe(0);
  });
});
