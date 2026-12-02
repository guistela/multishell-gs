import { describe, expect, it } from "vitest";
import { montaFila, PARADO_APOS_MS, type EntradaDeSessao } from "../inbox";

const T = Date.parse("2026-12-01T12:00:00.000Z");
const aviso = (over: Record<string, unknown> = {}) => ({
  id: "n1", session_id: "s1", space_id: "e1", title: "Claude precisa de você",
  body: "detalhe", level: "warn" as const, created_at: new Date(T - 60_000).toISOString(),
  ask: null, read: false, ...over,
});
const sessao = (over: Partial<EntradaDeSessao> = {}): EntradaDeSessao => ({
  id: "s1", titulo: "shell s1", espaco_id: "e1", harness_running: true,
  ultimo_output: T - 1000, ...over,
});
const espacos = { e1: "Peers", e2: "Opin" };

describe("montaFila", () => {
  it("pergunta sem resposta vira item que espera você", () => {
    const f = montaFila({
      notificacoes: [aviso({ ask: { options: ["Sim", "Não"], placeholder: null } })],
      sessoes: [sessao()], espacos, agora: T,
    });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ tipo: "pergunta", urgente: true, espaco: "Peers", opcoes: ["Sim", "Não"] });
  });

  it("pergunta já respondida sai da fila", () => {
    const f = montaFila({
      notificacoes: [aviso({ ask: { options: [], placeholder: null }, answer: "ok" })],
      sessoes: [sessao()], espacos, agora: T,
    });
    expect(f).toEqual([]);
  });

  it("aviso não lido entra, mas sem urgência", () => {
    const f = montaFila({ notificacoes: [aviso()], sessoes: [sessao()], espacos, agora: T });
    expect(f[0]).toMatchObject({ tipo: "aviso", urgente: false });
  });

  it("aviso já lido não enche a fila", () => {
    const f = montaFila({ notificacoes: [aviso({ read: true })], sessoes: [sessao()], espacos, agora: T });
    expect(f).toEqual([]);
  });

  // Shell que calou com o harness ligado é trabalho travado, não trabalho pronto.
  it("shell calado há muito tempo entra como parado", () => {
    const f = montaFila({
      notificacoes: [], espacos, agora: T,
      sessoes: [sessao({ ultimo_output: T - PARADO_APOS_MS - 1 })],
    });
    expect(f[0]).toMatchObject({ tipo: "parado", espaco: "Peers" });
  });

  it("harness desligado não é shell parado", () => {
    const f = montaFila({
      notificacoes: [], espacos, agora: T,
      sessoes: [sessao({ harness_running: false, ultimo_output: T - PARADO_APOS_MS - 1 })],
    });
    expect(f).toEqual([]);
  });

  it("shell que acabou de falar não é parado", () => {
    const f = montaFila({ notificacoes: [], sessoes: [sessao()], espacos, agora: T });
    expect(f).toEqual([]);
  });

  // A fila existe para ser atacada de cima para baixo.
  it("pergunta vem antes de aviso, e o mais velho antes do mais novo", () => {
    const f = montaFila({
      notificacoes: [
        aviso({ id: "a", created_at: new Date(T - 10_000).toISOString() }),
        aviso({ id: "p1", ask: { options: [], placeholder: null }, created_at: new Date(T - 5_000).toISOString() }),
        aviso({ id: "p2", ask: { options: [], placeholder: null }, created_at: new Date(T - 90_000).toISOString() }),
      ],
      sessoes: [sessao({ ultimo_output: T - PARADO_APOS_MS - 1 })], espacos, agora: T,
    });
    expect(f.map((i) => i.id)).toEqual(["p2", "p1", "a", "parado:s1"]);
  });

  it("espaço desconhecido não quebra: fica sem nome", () => {
    const f = montaFila({ notificacoes: [aviso({ space_id: "sumiu" })], sessoes: [], espacos, agora: T });
    expect(f[0].espaco).toBe("");
  });

  it("fila vazia é fila vazia", () => {
    expect(montaFila({ notificacoes: [], sessoes: [], espacos, agora: T })).toEqual([]);
  });
});
