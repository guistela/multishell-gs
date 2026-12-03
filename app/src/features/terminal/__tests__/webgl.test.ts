import { describe, expect, it, vi } from "vitest";
import { ligaWebgl, type AddonWebgl } from "../webgl";

function addonFalso() {
  let aoPerder: (() => void) | null = null;
  const addon: AddonWebgl & { perde: () => void } = {
    onContextLoss: (fn) => { aoPerder = fn; return { dispose: () => { aoPerder = null; } }; },
    dispose: vi.fn(),
    perde: () => aoPerder?.(),
  };
  return addon;
}

describe("ligaWebgl", () => {
  it("carrega o addon no terminal", () => {
    const addon = addonFalso(), term = { loadAddon: vi.fn() };
    ligaWebgl(term, () => addon);
    expect(term.loadAddon).toHaveBeenCalledWith(addon);
  });

  it("perda do contexto WebGL descarta o addon: o terminal volta ao DOM", () => {
    const addon = addonFalso();
    ligaWebgl({ loadAddon: vi.fn() }, () => addon);
    addon.perde();
    expect(addon.dispose).toHaveBeenCalledTimes(1);
  });

  it("WebGL indisponível não quebra o terminal: fica no DOM", () => {
    const term = { loadAddon: vi.fn(() => { throw new Error("WebGL2 not supported"); }) };
    const addon = addonFalso();
    expect(() => ligaWebgl(term, () => addon)).not.toThrow();
    expect(addon.dispose).toHaveBeenCalledTimes(1);
  });

  it("falha ao criar o addon também fica no DOM", () => {
    const term = { loadAddon: vi.fn() };
    expect(() => ligaWebgl(term, () => { throw new Error("sem GPU"); })).not.toThrow();
    expect(term.loadAddon).not.toHaveBeenCalled();
  });

  it("a função devolvida descarta o addon uma vez só", () => {
    const addon = addonFalso();
    const solta = ligaWebgl({ loadAddon: vi.fn() }, () => addon);
    solta(); solta();
    addon.perde();
    expect(addon.dispose).toHaveBeenCalledTimes(1);
  });
});
