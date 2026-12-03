// Um lugar só para buscar e guardar o que as cinco abas usam. Buscar por aba
// faria o mesmo trabalho várias vezes — e a varredura fria não é barata.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "../../bridge";
import type { CustosDoTime, EntidadeNo, ItemDaFila, MapaDeEspacos } from "../../types";

/** De quanto em quanto tempo a fila e o custo se atualizam. */
export const RECARGA_MS = 4000;

export interface EstadoDosDados {
  mapa: MapaDeEspacos | null;
  fila: ItemDaFila[];
  custos: CustosDoTime | null;
  carregando: boolean;
  erro: string | null;
  recarrega: () => void;
}

/** Índice por id. O mapa vem como listas para atravessar o IPC. */
export function indexa(mapa: MapaDeEspacos | null): Map<string, EntidadeNo> {
  const m = new Map<string, EntidadeNo>();
  if (!mapa) return m;
  for (const g of [mapa.espacos, mapa.projetos, mapa.shells, mapa.agentes, mapa.subsessoes, mapa.arquivos]) {
    for (const e of g as EntidadeNo[]) m.set(e.id, e);
  }
  return m;
}

export function useDadosDosEspacos(ativo: boolean): EstadoDosDados {
  const [mapa, setMapa] = useState<MapaDeEspacos | null>(null);
  const [fila, setFila] = useState<ItemDaFila[]>([]);
  const [custos, setCustos] = useState<CustosDoTime | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const vivo = useRef(true);

  const buscaMapa = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const m = await invoke<MapaDeEspacos>("espaco_mapa", {});
      if (vivo.current) setMapa(m ?? null);
    } catch (e) {
      if (vivo.current) setErro((e as Error).message);
    } finally {
      if (vivo.current) setCarregando(false);
    }
  }, []);

  // A fila e o custo são baratos: podem repetir sem pesar.
  const buscaLeves = useCallback(async () => {
    try {
      const [f, c] = await Promise.all([
        invoke<ItemDaFila[]>("inbox_fila", {}),
        invoke<CustosDoTime>("agent_custos", {}),
      ]);
      if (!vivo.current) return;
      if (f) setFila(f);
      if (c) setCustos(c);
    } catch {
      // Métrica é acessório: a tela mostra o que tem.
    }
  }, []);

  useEffect(() => {
    vivo.current = true;
    return () => { vivo.current = false; };
  }, []);

  useEffect(() => {
    if (!ativo) return;
    void buscaMapa();
    void buscaLeves();
    // Janela escondida não busca: ninguém está olhando.
    let relogio: ReturnType<typeof setInterval> | null = null;
    const para = () => { if (relogio) { clearInterval(relogio); relogio = null; } };
    const comeca = () => { if (!relogio) relogio = setInterval(() => void buscaLeves(), RECARGA_MS); };
    const aoTrocar = () => (document.hidden ? para() : comeca());
    aoTrocar();
    document.addEventListener("visibilitychange", aoTrocar);
    return () => { para(); document.removeEventListener("visibilitychange", aoTrocar); };
  }, [ativo, buscaMapa, buscaLeves]);

  return { mapa, fila, custos, carregando, erro, recarrega: buscaMapa };
}
