import { describe, expect, it } from "vitest";
import { filtraEventos, montaGrafo, OCIOSO_MS, opcoesDoFiltro, rotulo, tipoDoNo, vivosPorProjeto } from "../grafo";
import type { Evento } from "../../../types";

const T = 1_800_000_000_000;
const ev = (de: string, para: string | null, k: string, x = "", t = T, projeto = "peers-deck"): Evento =>
  ({ de, para, k: k as Evento["k"], x, t, sessao: "s1", projeto });

describe("tipoDoNo", () => {
  it("separa dono, sessão, agente e arquivo", () => {
    expect(tipoDoNo("dono")).toBe("dono");
    expect(tipoDoNo("sessao:s1")).toBe("sessao");
    expect(tipoDoNo("ag:abc")).toBe("agente");
    expect(tipoDoNo("arq:src/App.tsx")).toBe("arquivo");
  });
});

describe("rotulo", () => {
  it("arquivo mostra só o nome", () => {
    expect(rotulo("arq:src/features/App.tsx", {})).toBe("App.tsx");
  });

  it("agente usa a tarefa que a sessão delegou", () => {
    expect(rotulo("ag:a1b2c3d4e5", { "ag:a1b2c3d4e5": "Arruma o modal" })).toBe("Arruma o modal");
  });

  it("agente sem delegação cai no id curto", () => {
    expect(rotulo("ag:a1b2c3d4e5f6", {})).toBe("a1b2c3d4");
  });
});

describe("montaGrafo", () => {
  it("cria os nós das duas pontas da aresta", () => {
    const g = montaGrafo([ev("ag:a1", "arq:src/x.ts", "editou", "src/x.ts")], T);
    expect(g.nos.map((n) => n.id).sort()).toEqual(["ag:a1", "arq:src/x.ts"]);
    expect(g.arestas).toHaveLength(1);
  });

  it("repetição vira peso, não aresta nova", () => {
    const g = montaGrafo([
      ev("ag:a1", "arq:x.ts", "editou"),
      ev("ag:a1", "arq:x.ts", "editou", "", T + 1000),
    ], T + 1000);
    expect(g.arestas).toHaveLength(1);
    expect(g.arestas[0].peso).toBe(2);
  });

  it("tipos diferentes no mesmo par são arestas diferentes", () => {
    const g = montaGrafo([ev("ag:a1", "arq:x.ts", "editou"), ev("ag:a1", "arq:x.ts", "leu")], T);
    expect(g.arestas.map((a) => a.k).sort()).toEqual(["editou", "leu"]);
  });

  it("evento sem destino ainda conta atividade de quem agiu", () => {
    const g = montaGrafo([ev("ag:a1", null, "rodou", "npm test")], T);
    expect(g.nos).toHaveLength(1);
    expect(g.nos[0].acoes).toBe(1);
    expect(g.arestas).toEqual([]);
  });

  it("nó sem evento recente fica marcado como parado", () => {
    const g = montaGrafo([ev("ag:a1", "arq:x.ts", "editou")], T + OCIOSO_MS + 1);
    expect(g.nos.every((n) => n.ativo === false)).toBe(true);
  });

  it("nó com evento de agora fica ativo", () => {
    const g = montaGrafo([ev("ag:a1", "arq:x.ts", "editou")], T + 1000);
    expect(g.nos.every((n) => n.ativo === true)).toBe(true);
  });

  it("a delegação dá nome ao agente", () => {
    const g = montaGrafo([ev("sessao:s1", "ag:a1", "delegou", "Arruma o modal")], T);
    expect(g.nos.find((n) => n.id === "ag:a1")!.rotulo).toBe("Arruma o modal");
  });

  it("lista vazia dá grafo vazio", () => {
    expect(montaGrafo([], T)).toEqual({ nos: [], arestas: [] });
  });
});

describe("vivosPorProjeto", () => {
  it("conta só agentes, e separa os que ainda dão sinal", () => {
    const g = montaGrafo([
      ev("sessao:s1", "ag:a1", "delegou", "A", T),
      ev("sessao:s2", "ag:a2", "delegou", "B", T - OCIOSO_MS - 1, "insanos-app"),
      ev("ag:a1", "arq:x.ts", "editou", "", T),
    ], T);
    expect(vivosPorProjeto(g)).toEqual([
      { projeto: "peers-deck", vivos: 1, agentes: 1 },
      { projeto: "insanos-app", vivos: 0, agentes: 1 },
    ]);
  });
});

describe("filtraEventos", () => {
  const evs: Evento[] = [
    { ...ev("dono", "sessao:s1", "pediu", "arruma o login"), sessao: "s1", projeto: "peers-deck" },
    { ...ev("ag:a1", "arq:x.ts", "editou"), sessao: "s1", projeto: "peers-deck", grupo: "Explore" },
    { ...ev("ag:a2", "arq:y.ts", "editou"), sessao: "s2", projeto: "insanos", grupo: "dev-senior" },
  ];

  it("filtro vazio devolve tudo: todas as sessões juntas", () => {
    expect(filtraEventos(evs, {})).toHaveLength(3);
  });

  it("por sessão", () => {
    expect(filtraEventos(evs, { sessao: "s2" }).map((e) => e.de)).toEqual(["ag:a2"]);
  });

  it("por projeto", () => {
    expect(filtraEventos(evs, { projeto: "peers-deck" })).toHaveLength(2);
  });

  it("por grupo de agentes: só os eventos daquele tipo de agente", () => {
    expect(filtraEventos(evs, { grupo: "Explore" }).map((e) => e.de)).toEqual(["ag:a1"]);
  });

  it("os filtros se somam", () => {
    expect(filtraEventos(evs, { projeto: "insanos", grupo: "Explore" })).toEqual([]);
  });
});

describe("opcoesDoFiltro", () => {
  const evs: Evento[] = [
    { ...ev("dono", "sessao:s1", "pediu", "arruma o login do app", T), sessao: "s1", projeto: "peers-deck" },
    { ...ev("ag:a1", null, "rodou", "", T + 10), sessao: "s1", projeto: "peers-deck", grupo: "Explore" },
    { ...ev("ag:a2", null, "rodou", "", T + 50), sessao: "s2", projeto: "insanos", grupo: "dev-senior" },
    { ...ev("ag:a3", null, "rodou", "", T + 60), sessao: "s2", projeto: "insanos", grupo: "Explore" },
  ];

  it("lista projetos e grupos sem repetir, em ordem", () => {
    const o = opcoesDoFiltro(evs, {});
    expect(o.projetos).toEqual(["insanos", "peers-deck"]);
    expect(o.grupos).toEqual(["dev-senior", "Explore"]);
  });

  it("sessões: a mais recente primeiro, com o primeiro pedido como nome", () => {
    const o = opcoesDoFiltro(evs, {});
    expect(o.sessoes.map((s) => s.id)).toEqual(["s2", "s1"]);
    expect(o.sessoes[1]).toMatchObject({ projeto: "peers-deck", nome: "arruma o login do app" });
  });

  it("sessão sem pedido lido usa o id curto", () => {
    expect(opcoesDoFiltro(evs, {}).sessoes[0].nome).toBe("s2");
  });

  it("com projeto escolhido, só as sessões e grupos dele", () => {
    const o = opcoesDoFiltro(evs, { projeto: "peers-deck" });
    expect(o.sessoes.map((s) => s.id)).toEqual(["s1"]);
    expect(o.grupos).toEqual(["Explore"]);
  });
});
