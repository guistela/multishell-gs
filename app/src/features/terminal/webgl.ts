import { WebglAddon } from "@xterm/addon-webgl";

/** O pedaço do WebglAddon que usamos. Os testes passam um falso. */
export interface AddonWebgl {
  onContextLoss(fn: () => void): { dispose(): void };
  dispose(): void;
}

/**
 * Desenha o terminal na GPU. O renderer padrão (DOM) recalcula o layout a
 * cada linha que chega: com um agente escrevendo sem parar, é o maior custo
 * de CPU do app. Sem WebGL, ou se o contexto se perde (GPU reiniciada,
 * muitos contextos abertos), o addon sai e o xterm volta ao DOM sozinho.
 * Devolve a função que descarta o addon.
 */
export function ligaWebgl(
  term: { loadAddon(addon: never): void },
  cria: () => AddonWebgl = () => new WebglAddon(),
): () => void {
  let addon: AddonWebgl;
  try { addon = cria(); } catch { return () => {}; }
  let solto = false;
  const solta = () => { if (solto) return; solto = true; perda?.dispose(); addon.dispose(); };
  let perda: { dispose(): void } | null = null;
  try {
    perda = addon.onContextLoss(solta);
    term.loadAddon(addon as never);
  } catch {
    solta();
  }
  return solta;
}
