// Costura a varredura dos transcripts com os eventos ao vivo e devolve o que o
// mapa tipado precisa. Fica separado de propósito: `espaco-grafo.ts` não
// conhece disco nem formato de transcript, e por isso é fácil de testar.
import type { SubagenteCompleto } from "./agent-scan.js";
import type { Evento } from "./agent-events.js";
import type { DepsDoMapa, EntradaDeAgente, EntradaDeShell } from "./espaco-grafo.js";

export interface DepsDaCostura {
  espacos: string[];
  subagentes: SubagenteCompleto[];
  eventos: Evento[];
}

const quando = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

/** Caminho do arquivo a partir do id do nó (`arq:<caminho>`). */
const caminhoDe = (id: string): string | null => (id.startsWith("arq:") ? id.slice(4) : null);

export function montaDepsDoMapa(deps: DepsDaCostura): DepsDoMapa {
  // Arquivos por quem tocou. O evento sabe o autor; o varredor, não.
  const arquivosDoAgente = new Map<string, Set<string>>();
  const arquivosDoShell = new Map<string, Set<string>>();

  for (const e of deps.eventos) {
    const caminho = e.para ? caminhoDe(e.para) : null;
    if (!caminho) continue;
    if (e.de.startsWith("ag:")) {
      const id = e.de.slice(3);
      (arquivosDoAgente.get(id) ?? arquivosDoAgente.set(id, new Set()).get(id)!).add(caminho);
    } else if (e.de.startsWith("sessao:")) {
      const id = e.de.slice(7);
      (arquivosDoShell.get(id) ?? arquivosDoShell.set(id, new Set()).get(id)!).add(caminho);
    }
  }

  const porSessao = new Map<string, EntradaDeShell>();
  for (const s of deps.subagentes) {
    let shell = porSessao.get(s.sessao);
    if (!shell) {
      shell = {
        id: s.sessao, espaco: s.espaco, projeto: s.projeto,
        projeto_caminho: s.projeto_caminho ?? "",
        titulo: `shell ${s.sessao.slice(0, 8)}`,
        agentes: [], arquivos: [...(arquivosDoShell.get(s.sessao) ?? [])],
        nasceu: null, morreu: null,
      };
      porSessao.set(s.sessao, shell);
    }

    const agente: EntradaDeAgente = {
      id: s.agente_id ?? s.id,
      tipo: s.tipo,
      tarefa: s.tarefa,
      status: s.status,
      nasceu: quando(s.inicio),
      // Quem ainda trabalha não morre: marcar aqui o apagaria do mapa assim que
      // a linha do tempo passasse pelo instante.
      morreu: s.status === "rodando" ? null : quando(s.fim) ?? quando(s.ultimo_sinal),
      subsessao: s.subsessao ?? null,
      arquivos: [...(arquivosDoAgente.get(s.agente_id ?? "") ?? [])],
    };
    shell.agentes.push(agente);
    const n = agente.nasceu;
    if (n != null) shell.nasceu = shell.nasceu == null ? n : Math.min(shell.nasceu, n);
  }

  // Shell que só a sessão tocou arquivo, sem subagente nenhum, ainda conta.
  for (const [sessao, arqs] of arquivosDoShell) {
    const shell = porSessao.get(sessao);
    if (shell) shell.arquivos = [...new Set([...(shell.arquivos ?? []), ...arqs])];
  }

  return { espacos: deps.espacos, shells: [...porSessao.values()] };
}
