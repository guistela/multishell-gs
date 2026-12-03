// A camada viva do canvas: o que cada entidade acabou de fazer.
//
// O mapa (`espaco_mapa`) diz quem existe. Ele não diz quem está trabalhando
// agora. Isto aqui lê os eventos do tailer e devolve, por entidade, o último
// evento, o ritmo recente e se deu sinal há pouco. Nada vai para o disco e
// nada sai da máquina: é o mesmo transcript que o painel já lê.
import { createContext, useEffect, useRef, useState } from "react";
import { invoke } from "../../bridge";
import type { Evento, EventosAoVivo } from "../../types";

/** Baldes do pulso, do mais velho para o mais novo. */
export const BALDES = 12;
export const BALDE_MS = 10_000;
/** Sem sinal por mais que isto, a entidade para de respirar. */
export const ATIVO_MS = 20_000;
/** De quanto em quanto o renderer pede o que mudou. */
export const PASSO_MS = 2000;
/** Evento mais velho que isto sai da memória do renderer. */
export const MEMORIA_MS = 10 * 60_000;

export interface Atividade {
  ultimo: Evento | null;
  /** Quantos eventos dela ainda estão na memória do renderer. */
  acoes: number;
  pulso: number[];
  ativo: boolean;
}

/** O canvas lê daqui. Fica em contexto de propósito: o conteúdo dos cartões
 *  não pode depender da atividade, senão o layout se refaz a cada 2 s. */
export const VivoCtx = createContext<Map<string, Atividade>>(new Map());

/** Nó do evento (`ag:x`) para id de entidade do mapa (`agente:x`). */
export function idDaEntidade(no: string): string | null {
  if (no.startsWith("ag:")) return `agente:${no.slice(3)}`;
  if (no.startsWith("sessao:")) return `shell:${no.slice(7)}`;
  if (no.startsWith("arq:")) return `arquivo:${no.slice(4)}`;
  return null;
}

export function atividadePorEntidade(eventos: Evento[], agora: number): Map<string, Atividade> {
  const out = new Map<string, Atividade>();
  const inicio = agora - BALDES * BALDE_MS;

  for (const e of eventos) {
    const id = idDaEntidade(e.de);
    if (!id) continue;

    let a = out.get(id);
    if (!a) {
      a = { ultimo: null, acoes: 0, pulso: new Array<number>(BALDES).fill(0), ativo: false };
      out.set(id, a);
    }
    a.acoes += 1;
    if (!a.ultimo || e.t >= a.ultimo.t) a.ultimo = e;
    if (e.t >= inicio) {
      const i = Math.min(BALDES - 1, Math.max(0, Math.floor((e.t - inicio) / BALDE_MS)));
      a.pulso[i] += 1;
    }
  }

  for (const a of out.values()) a.ativo = a.ultimo != null && agora - a.ultimo.t <= ATIVO_MS;
  return out;
}

/** Altura 0–1 de cada balde, medida contra o balde mais cheio. */
export function alturasDoPulso(pulso: number[]): number[] {
  const teto = Math.max(1, ...pulso);
  return pulso.map((n) => n / teto);
}

/** Pede ao main só o que entrou desde a última volta. Para quando a aba esconde. */
export function useEventosAoVivo(ativo: boolean): Map<string, Atividade> {
  const [atividade, setAtividade] = useState<Map<string, Atividade>>(new Map());
  const memoria = useRef<Evento[]>([]);
  const cursor = useRef(0);

  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    let timer = 0;

    const volta = async () => {
      if (!vivo) return;
      if (!document.hidden) {
        try {
          const r = await invoke<EventosAoVivo>("agent_live_events", { desde: cursor.current });
          if (!vivo) return;
          if (r.eventos.length > 0) {
            for (const e of r.eventos) if (e.t > cursor.current) cursor.current = e.t;
            memoria.current = memoria.current.concat(r.eventos);
          }
          const agora = Date.now();
          const corte = agora - MEMORIA_MS;
          memoria.current = memoria.current.filter((e) => e.t >= corte);
          setAtividade(atividadePorEntidade(memoria.current, agora));
        } catch {
          // Tailer fora do ar não pode derrubar a tela. Tenta de novo no passo.
        }
      }
      timer = window.setTimeout(volta, PASSO_MS);
    };

    volta();
    return () => { vivo = false; window.clearTimeout(timer); };
  }, [ativo]);

  return atividade;
}
