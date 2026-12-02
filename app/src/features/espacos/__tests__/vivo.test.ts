import { describe, expect, it } from "vitest";
import type { Evento } from "../../../types";
import { ATIVO_MS, BALDES, BALDE_MS, atividadePorEntidade, idDaEntidade } from "../vivo";

const AGORA = Date.parse("2026-12-02T12:00:00.000Z");
const ev = (de: string, t: number, extra: Partial<Evento> = {}): Evento => ({
  t, k: "editou", de, para: "arq:/a/b.ts", x: "b.ts", sessao: "s1", projeto: "proj", ...extra,
});

describe("idDaEntidade", () => {
  it("traduz o nó do evento para o id do mapa", () => {
    expect(idDaEntidade("ag:abc")).toBe("agente:abc");
    expect(idDaEntidade("sessao:s1")).toBe("shell:s1");
    expect(idDaEntidade("arq:/a/b.ts")).toBe("arquivo:/a/b.ts");
  });

  it("devolve nulo para o dono, que não é entidade do mapa", () => {
    expect(idDaEntidade("dono")).toBeNull();
  });
});

describe("atividadePorEntidade", () => {
  it("guarda o evento mais novo de cada entidade", () => {
    const mapa = atividadePorEntidade([
      ev("ag:a", AGORA - 5000, { x: "velho" }),
      ev("ag:a", AGORA - 1000, { x: "novo" }),
      ev("ag:b", AGORA - 2000, { x: "outro" }),
    ], AGORA);

    expect(mapa.get("agente:a")?.ultimo?.x).toBe("novo");
    expect(mapa.get("agente:b")?.ultimo?.x).toBe("outro");
  });

  it("conta todas as ações, mesmo as de fora da janela do pulso", () => {
    const fora = AGORA - BALDES * BALDE_MS - 60_000;
    const mapa = atividadePorEntidade([ev("ag:a", fora), ev("ag:a", AGORA - 1000)], AGORA);

    expect(mapa.get("agente:a")?.acoes).toBe(2);
    expect(mapa.get("agente:a")?.pulso.reduce((s, n) => s + n, 0)).toBe(1);
  });

  it("põe o pulso em baldes do mais velho para o mais novo", () => {
    const mapa = atividadePorEntidade([
      ev("ag:a", AGORA - BALDE_MS / 2),
      ev("ag:a", AGORA - BALDE_MS / 2),
      ev("ag:a", AGORA - BALDE_MS * 2.5),
    ], AGORA);

    const pulso = mapa.get("agente:a")!.pulso;
    expect(pulso).toHaveLength(BALDES);
    expect(pulso[BALDES - 1]).toBe(2);
    expect(pulso[BALDES - 3]).toBe(1);
  });

  it("só fica ativo quem deu sinal há pouco", () => {
    const mapa = atividadePorEntidade([
      ev("ag:a", AGORA - 1000),
      ev("ag:b", AGORA - ATIVO_MS - 1000),
    ], AGORA);

    expect(mapa.get("agente:a")?.ativo).toBe(true);
    expect(mapa.get("agente:b")?.ativo).toBe(false);
  });

  it("ignora o dono", () => {
    const mapa = atividadePorEntidade([ev("dono", AGORA - 500)], AGORA);
    expect(mapa.size).toBe(0);
  });
});
