import { describe, expect, it, vi } from "vitest";
import { SONS, somLigado, somPara, toca, type SomKind } from "../notify-sound";

const aviso = (level: "info" | "warn" | "urgent", pergunta: boolean, respondida = false) => ({
  level,
  ask: pergunta ? { options: [], placeholder: null } : null,
  answer: pergunta && !respondida ? undefined : null,
});

describe("somPara", () => {
  it("pergunta sem resposta toca o som de pergunta", () => {
    expect(somPara(aviso("warn", true))).toBe("pergunta");
  });

  it("pergunta já respondida não é mais pergunta", () => {
    expect(somPara(aviso("warn", true, true))).toBe("atencao");
  });

  it("aviso info é turno terminado", () => {
    expect(somPara(aviso("info", false))).toBe("pronto");
  });

  it("aviso warn pede atenção", () => {
    expect(somPara(aviso("warn", false))).toBe("atencao");
  });

  it("aviso urgent pede atenção", () => {
    expect(somPara(aviso("urgent", false))).toBe("atencao");
  });

  it("cada som é um arquivo diferente", () => {
    const todos = Object.values(SONS);
    expect(new Set(todos).size).toBe(todos.length);
  });
});

describe("toca", () => {
  const kinds: SomKind[] = ["pergunta", "pronto", "atencao"];

  it("toca o arquivo do som pedido", () => {
    const player = vi.fn();
    toca("pergunta", { ligado: true, plataforma: "darwin", player });
    expect(player).toHaveBeenCalledWith(SONS.pergunta);
  });

  it("desligado não toca nada", () => {
    const player = vi.fn();
    toca("pergunta", { ligado: false, plataforma: "darwin", player });
    expect(player).not.toHaveBeenCalled();
  });

  it("fora do macOS cai no beep", () => {
    const player = vi.fn();
    const beep = vi.fn();
    toca("pronto", { ligado: true, plataforma: "win32", player, beep });
    expect(player).not.toHaveBeenCalled();
    expect(beep).toHaveBeenCalledTimes(1);
  });

  it("player que explode não derruba quem chamou", () => {
    const player = vi.fn(() => { throw new Error("afplay sumiu"); });
    expect(() => toca("pronto", { ligado: true, plataforma: "darwin", player })).not.toThrow();
  });

  it("todo som tem arquivo", () => {
    for (const k of kinds) expect(SONS[k]).toMatch(/\.aiff$/);
  });
});

describe("somLigado", () => {
  it("sem configuração nenhuma, o som vem ligado", () => {
    expect(somLigado(null)).toBe(true);
    expect(somLigado({})).toBe(true);
  });

  it("só `false` explícito desliga", () => {
    expect(somLigado({ notification_sounds: false })).toBe(false);
    expect(somLigado({ notification_sounds: true })).toBe(true);
  });

  it("valor estranho não desliga por acidente", () => {
    expect(somLigado({ notification_sounds: "nao" })).toBe(true);
  });
});
