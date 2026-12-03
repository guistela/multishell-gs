import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { intervaloVisivel } from "../relogio";

/** Documento falso: só o que o relógio usa. */
function documentoFalso(hidden = false) {
  const alvo = new EventTarget() as EventTarget & { hidden: boolean };
  alvo.hidden = hidden;
  const troca = (h: boolean) => { alvo.hidden = h; alvo.dispatchEvent(new Event("visibilitychange")); };
  return { doc: alvo, troca };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("intervaloVisivel", () => {
  it("roda na hora e depois a cada intervalo, com a janela visível", () => {
    const { doc } = documentoFalso();
    const fn = vi.fn();
    intervaloVisivel(fn, 1000, doc);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it("para com a janela escondida e volta rodando na hora ao reaparecer", () => {
    const { doc, troca } = documentoFalso();
    const fn = vi.fn();
    intervaloVisivel(fn, 1000, doc);
    troca(true);
    vi.advanceTimersByTime(10_000);
    expect(fn).toHaveBeenCalledTimes(1);
    troca(false);
    expect(fn).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("começando escondido, não roda até a janela aparecer", () => {
    const { doc, troca } = documentoFalso(true);
    const fn = vi.fn();
    intervaloVisivel(fn, 1000, doc);
    vi.advanceTimersByTime(5000);
    expect(fn).not.toHaveBeenCalled();
    troca(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("a função devolvida para o relógio e solta o evento", () => {
    const { doc, troca } = documentoFalso();
    const fn = vi.fn();
    const para = intervaloVisivel(fn, 1000, doc);
    para();
    vi.advanceTimersByTime(5000);
    troca(true); troca(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("dois eventos de visível seguidos não criam dois relógios", () => {
    const { doc, troca } = documentoFalso();
    const fn = vi.fn();
    intervaloVisivel(fn, 1000, doc);
    troca(false); troca(false);
    fn.mockClear();
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
