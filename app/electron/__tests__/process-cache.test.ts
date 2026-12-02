import { beforeEach, describe, expect, it, vi } from "vitest";
import { criaLeitorDeProcessos, IDADE_MAXIMA_MS } from "../process-cache";

/** `ps -A` custa 250ms com mil processos. Cada chamada dessas era uma varredura
 *  nova, a cada 2s, por janela aberta. O cache existe por causa disso. */
describe("criaLeitorDeProcessos", () => {
  let relogio: number;
  const agora = () => relogio;

  beforeEach(() => { relogio = 1_000_000; });

  it("duas leituras seguidas rodam o ps uma vez só", async () => {
    const ps = vi.fn(async () => "  10     1  1000  5.0\n");
    const le = criaLeitorDeProcessos({ ps, agora });
    await le([10]);
    await le([10]);
    expect(ps).toHaveBeenCalledTimes(1);
  });

  it("chamadas ao mesmo tempo compartilham uma varredura", async () => {
    let solta: (s: string) => void = () => {};
    const ps = vi.fn(() => new Promise<string>((ok) => { solta = ok; }));
    const le = criaLeitorDeProcessos({ ps, agora });
    const a = le([10]);
    const b = le([10]);
    solta("  10     1  1000  5.0\n");
    await Promise.all([a, b]);
    expect(ps).toHaveBeenCalledTimes(1);
  });

  it("passada a validade, varre de novo", async () => {
    const ps = vi.fn(async () => "  10     1  1000  5.0\n");
    const le = criaLeitorDeProcessos({ ps, agora });
    await le([10]);
    relogio += IDADE_MAXIMA_MS + 1;
    await le([10]);
    expect(ps).toHaveBeenCalledTimes(2);
  });

  it("soma a árvore inteira do processo raiz", async () => {
    const ps = async () => [
      "   10     1  1000  1.0",
      "   11    10  2000  2.0",
      "   12    11   500  0.5",
      "   99     1  9999  9.9",
    ].join("\n");
    const le = criaLeitorDeProcessos({ ps, agora });
    const r = await le([10]);
    expect(r.memory[10]).toBe((1000 + 2000 + 500) * 1024);
    expect(r.cpu[10]).toBeCloseTo(3.5);
  });

  it("raiz nova no mesmo ciclo é respondida pelo cache, sem novo ps", async () => {
    const ps = vi.fn(async () => "   10     1  1000  1.0\n   20     1  2000  2.0\n");
    const le = criaLeitorDeProcessos({ ps, agora });
    await le([10]);
    const r = await le([20]);
    expect(ps).toHaveBeenCalledTimes(1);
    expect(r.memory[20]).toBe(2000 * 1024);
  });

  it("lista vazia nem chama o ps", async () => {
    const ps = vi.fn(async () => "");
    const le = criaLeitorDeProcessos({ ps, agora });
    expect(await le([])).toEqual({ memory: {}, cpu: {} });
    expect(ps).not.toHaveBeenCalled();
  });

  it("ps que falha não derruba: métrica é acessório", async () => {
    const ps = vi.fn(async () => { throw new Error("sem ps"); });
    const le = criaLeitorDeProcessos({ ps, agora });
    expect(await le([10])).toEqual({ memory: {}, cpu: {} });
  });

  it("falha não fica grudada no cache", async () => {
    let falha = true;
    const ps = vi.fn(async () => { if (falha) throw new Error("x"); return "   10     1  1000  1.0\n"; });
    const le = criaLeitorDeProcessos({ ps, agora });
    await le([10]);
    falha = false;
    const r = await le([10]);
    expect(r.memory[10]).toBe(1000 * 1024);
  });
});
