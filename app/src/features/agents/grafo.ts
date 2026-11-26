// Monta o grafo a partir dos eventos. Puro: nada de DOM, nada de d3 aqui.
// Assim o desenho é um detalhe e a lógica é testável.
import type { Evento, TipoNo, No, Aresta, Grafo } from "../../types";

/** Quanto tempo sem evento até o nó ser considerado parado. */
export const OCIOSO_MS = 2 * 60 * 1000;

export function tipoDoNo(id: string): TipoNo {
  if (id === "dono") return "dono";
  if (id.startsWith("sessao:")) return "sessao";
  if (id.startsWith("ag:")) return "agente";
  return "arquivo";
}

/** Rótulo curto. O id completo é longo demais para caber no círculo. */
export function rotulo(id: string, nomes: Record<string, string>): string {
  if (id === "dono") return "Dono";
  const nome = nomes[id];
  if (nome) return nome;
  if (id.startsWith("sessao:")) return "Sessão";
  if (id.startsWith("ag:")) return id.slice(3, 11);
  const caminho = id.slice(4);
  return caminho.split("/").pop() || caminho;
}

/** Arestas que não apontam para nenhum nó viram só atividade do autor. */
export function montaGrafo(eventos: Evento[], agora: number): Grafo {
  const nos = new Map<string, No>();
  const arestas = new Map<string, Aresta>();
  const nomes: Record<string, string> = {};

  const toca = (id: string, t: number) => {
    const n = nos.get(id);
    if (n) {
      n.ultimo = Math.max(n.ultimo, t);
      n.acoes += 1;
      return n;
    }
    const novo: No = { id, tipo: tipoDoNo(id), rotulo: "", ultimo: t, acoes: 1, projeto: "" };
    nos.set(id, novo);
    return novo;
  };

  for (const e of eventos) {
    const de = toca(e.de, e.t);
    if (!de.projeto) de.projeto = e.projeto;
    // O nome do agente só aparece na delegação: é lá que vem a tarefa dele.
    if (e.k === "delegou" && e.para) nomes[e.para] = e.x || "agente";
    if (!e.para) continue;
    const para = toca(e.para, e.t);
    if (!para.projeto) para.projeto = e.projeto;

    const chave = `${e.de}>${e.para}:${e.k}`;
    const a = arestas.get(chave);
    if (a) { a.peso += 1; a.ultimo = Math.max(a.ultimo, e.t); }
    else arestas.set(chave, { de: e.de, para: e.para, k: e.k, peso: 1, ultimo: e.t });
  }

  for (const n of nos.values()) {
    n.rotulo = rotulo(n.id, nomes);
    n.ativo = agora - n.ultimo < OCIOSO_MS;
  }

  return { nos: [...nos.values()], arestas: [...arestas.values()] };
}

/** Quantos agentes ainda dão sinal, por projeto. */
export function vivosPorProjeto(g: Grafo): Array<{ projeto: string; vivos: number; agentes: number }> {
  const m = new Map<string, { projeto: string; vivos: number; agentes: number }>();
  for (const n of g.nos) {
    if (n.tipo !== "agente") continue;
    const f = m.get(n.projeto) ?? { projeto: n.projeto, vivos: 0, agentes: 0 };
    f.agentes += 1;
    if (n.ativo) f.vivos += 1;
    m.set(n.projeto, f);
  }
  return [...m.values()].sort((a, b) => b.vivos - a.vivos || b.agentes - a.agentes);
}
