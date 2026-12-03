/**
 * `setInterval` que só corre com a janela visível. Minimizada ou escondida,
 * ninguém olha o número: cada volta seria CPU (e às vezes um `ps`) à toa.
 * Ao reaparecer, roda na hora, para a tela não mostrar dado velho.
 * Devolve a função que para o relógio.
 */
export function intervaloVisivel(
  fn: () => void,
  ms: number,
  doc: Pick<Document, "hidden" | "addEventListener" | "removeEventListener"> = document,
): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const para = () => { if (timer) { clearInterval(timer); timer = null; } };
  const comeca = () => {
    if (timer) return;
    fn();
    timer = setInterval(fn, ms);
  };
  const aoTrocar = () => (doc.hidden ? para() : comeca());
  aoTrocar();
  doc.addEventListener("visibilitychange", aoTrocar);
  return () => { para(); doc.removeEventListener("visibilitychange", aoTrocar); };
}
