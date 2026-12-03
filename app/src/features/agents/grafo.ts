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

/** Recorte do grafo. Campo vazio = todos. Os campos se somam. */
export interface Filtro { projeto?: string; sessao?: string; grupo?: string }

export function filtraEventos(eventos: Evento[], f: Filtro): Evento[] {
  return eventos.filter((e) =>
    (!f.projeto || e.projeto === f.projeto) &&
    (!f.sessao || e.sessao === f.sessao) &&
    (!f.grupo || e.grupo === f.grupo));
}

export interface OpcaoSessao { id: string; projeto: string; nome: string; ultimo: number }

const emOrdem = (l: Iterable<string>) => [...new Set(l)].filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

/** O que cada seletor oferece. Sessões e grupos seguem o projeto escolhido;
 *  os grupos seguem também a sessão. A sessão leva o nome do primeiro pedido. */
export function opcoesDoFiltro(eventos: Evento[], f: Filtro): { projetos: string[]; sessoes: OpcaoSessao[]; grupos: string[] } {
  const doProjeto = f.projeto ? eventos.filter((e) => e.projeto === f.projeto) : eventos;
  const sessoes = new Map<string, OpcaoSessao>();
  for (const e of doProjeto) {
    const s = sessoes.get(e.sessao) ?? { id: e.sessao, projeto: e.projeto, nome: "", ultimo: e.t };
    if (!s.nome && e.k === "pediu" && e.x) s.nome = e.x.slice(0, 48);
    s.ultimo = Math.max(s.ultimo, e.t);
    sessoes.set(e.sessao, s);
  }
  for (const s of sessoes.values()) s.nome ||= s.id.slice(0, 8);
  const daSessao = f.sessao ? doProjeto.filter((e) => e.sessao === f.sessao) : doProjeto;
  return {
    projetos: emOrdem(eventos.map((e) => e.projeto)),
    sessoes: [...sessoes.values()].sort((a, b) => b.ultimo - a.ultimo),
    grupos: emOrdem(daSessao.map((e) => e.grupo ?? "")),
  };
}
