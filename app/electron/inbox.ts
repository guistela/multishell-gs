// A fila única: tudo que espera por você, dos espaços todos, num lugar só.
// Hoje isso está espalhado — pergunta no painel, aviso no badge, shell parado
// só se você olhar card a card. Ir atrás de cada um é o que trava o trabalho.
import type { AgentNotification } from "./notifications.js";

export type TipoItem = "pergunta" | "aviso" | "parado";

/** O que a fila precisa saber de cada sessão. */
export interface EntradaDeSessao {
  id: string;
  titulo: string;
  espaco_id: string | null;
  harness_running: boolean;
  /** Último byte que o agente escreveu, em ms. `null` = nunca falou. */
  ultimo_output: number | null;
}

export interface ItemDaFila {
  id: string;
  tipo: TipoItem;
  /** Nome do espaço. Vazio quando o espaço sumiu. */
  espaco: string;
  sessao: string;
  titulo: string;
  corpo: string;
  /** Quando aconteceu, em ms. */
  em: number;
  opcoes: string[];
  /** Pergunta trava o agente. Aviso não. */
  urgente: boolean;
}

/** Silêncio maior que isto, com o harness ligado, é trabalho travado. */
export const PARADO_APOS_MS = 15 * 60 * 1000;

/** Ordem de ataque: primeiro o que bloqueia, depois o que só informa. */
const PESO: Record<TipoItem, number> = { pergunta: 0, aviso: 1, parado: 2 };

export interface DepsDaFila {
  notificacoes: AgentNotification[];
  sessoes: EntradaDeSessao[];
  /** id do espaço → nome. */
  espacos: Record<string, string>;
  agora?: number;
}

export function montaFila(deps: DepsDaFila): ItemDaFila[] {
  const agora = deps.agora ?? Date.now();
  const nome = (id: string | null) => (id ? deps.espacos[id] ?? "" : "");
  const itens: ItemDaFila[] = [];

  for (const n of deps.notificacoes) {
    const esperando = n.ask !== null && n.answer === undefined;
    // Aviso já lido não é pendência. Pergunta respondida também não.
    if (!esperando && (n.read || n.ask !== null)) continue;
    itens.push({
      id: n.id,
      tipo: esperando ? "pergunta" : "aviso",
      espaco: nome(n.space_id),
      sessao: n.session_id,
      titulo: n.title,
      corpo: n.body ?? "",
      em: Date.parse(n.created_at) || agora,
      opcoes: esperando ? [...(n.ask?.options ?? [])] : [],
      urgente: esperando,
    });
  }

  for (const s of deps.sessoes) {
    if (!s.harness_running) continue;
    const quieto = s.ultimo_output == null ? Infinity : agora - s.ultimo_output;
    if (quieto <= PARADO_APOS_MS) continue;
    itens.push({
      id: `parado:${s.id}`,
      tipo: "parado",
      espaco: nome(s.espaco_id),
      sessao: s.id,
      titulo: "Sem sinal",
      corpo: s.titulo,
      em: s.ultimo_output ?? agora,
      opcoes: [],
      urgente: false,
    });
  }

  return itens.sort((a, b) => PESO[a.tipo] - PESO[b.tipo] || a.em - b.em);
}
