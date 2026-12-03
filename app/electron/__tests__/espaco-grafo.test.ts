import { describe, expect, it } from "vitest";
import { filhosDe, janelaDoTempo, mencoesNaoLigadas, montaMapa, vivosEm, vizinhanca, type EntradaDeShell } from "../espaco-grafo";

const shell = (over: Partial<EntradaDeShell> = {}): EntradaDeShell => ({
  id: "s1", espaco: "Peers", projeto: "peers-deck", titulo: "shell s1",
  agentes: [{ id: "ag1", tipo: "dev-senior", tarefa: "Arruma o modal", status: "rodando" }],
  arquivos: ["src/App.tsx"], ...over,
});

describe("montaMapa", () => {
  it("cria uma entidade por espaço, projeto, shell e agente", () => {
    const m = montaMapa({ espacos: ["Peers"], shells: [shell()] });
    expect(m.espacos.map((e) => e.id)).toEqual(["espaco:Peers"]);
    expect(m.projetos.map((p) => p.id)).toEqual(["projeto:peers-deck"]);
    expect(m.shells.map((s) => s.id)).toEqual(["shell:s1"]);
    expect(m.agentes.map((a) => a.id)).toEqual(["agente:ag1"]);
  });

  it("o espaço aponta para os projetos e shells dele", () => {
    const m = montaMapa({ espacos: ["Peers"], shells: [shell()] });
    const e = m.espacos[0];
    expect(e.projetos).toEqual([{ tipo: "projeto", id: "projeto:peers-deck" }]);
    expect(e.shells).toEqual([{ tipo: "shell", id: "shell:s1" }]);
  });

  it("espaço sem shell nenhum ainda existe no mapa", () => {
    const m = montaMapa({ espacos: ["Peers", "Vazio"], shells: [shell()] });
    expect(m.espacos.map((e) => e.nome)).toEqual(["Peers", "Vazio"]);
    expect(m.espacos[1].shells).toEqual([]);
  });

  // Backlink é derivado. Escrever à mão seria convite a link mentindo.
  it("o projeto sabe quem o cita, sem ninguém escrever isso", () => {
    const m = montaMapa({ espacos: ["Peers"], shells: [shell()] });
    expect(m.projetos[0].citadoPor).toContainEqual({ tipo: "espaco", id: "espaco:Peers" });
  });

  it("projeto usado por dois espaços tem dois backlinks", () => {
    const m = montaMapa({
      espacos: ["Peers", "Opin"],
      shells: [shell(), shell({ id: "s2", espaco: "Opin" })],
    });
    expect(m.projetos[0].citadoPor).toHaveLength(2);
  });

  it("o mesmo agente não vira duas entidades", () => {
    const m = montaMapa({ espacos: ["Peers"], shells: [shell(), shell({ id: "s2" })] });
    expect(m.agentes).toHaveLength(1);
  });
});

describe("mencoesNaoLigadas", () => {
  it("acha projeto que dois espaços tocam sem ligação declarada", () => {
    const m = montaMapa({
      espacos: ["Peers", "Opin"],
      shells: [shell(), shell({ id: "s2", espaco: "Opin" })],
    });
    const soltas = mencoesNaoLigadas(m);
    expect(soltas).toContainEqual({ alvo: "projeto:peers-deck", espacos: ["Opin", "Peers"], motivo: "projeto" });
  });

  it("acha arquivo tocado por espaços diferentes", () => {
    const m = montaMapa({
      espacos: ["Peers", "Opin"],
      shells: [shell(), shell({ id: "s2", espaco: "Opin", projeto: "opin", arquivos: ["src/App.tsx"] })],
    });
    expect(mencoesNaoLigadas(m).some((x) => x.motivo === "arquivo")).toBe(true);
  });

  it("um espaço só não é menção não ligada", () => {
    const m = montaMapa({ espacos: ["Peers"], shells: [shell()] });
    expect(mencoesNaoLigadas(m)).toEqual([]);
  });
});

describe("vizinhanca", () => {
  const m = montaMapa({
    espacos: ["Peers", "Opin"],
    shells: [shell(), shell({ id: "s2", espaco: "Opin", projeto: "opin", arquivos: [] })],
  });

  it("devolve o nó, o que ele cita e quem o cita", () => {
    const v = vizinhanca(m, "espaco:Peers");
    expect(v).toContain("espaco:Peers");
    expect(v).toContain("projeto:peers-deck");
    expect(v).toContain("shell:s1");
  });

  it("não traz o que é de outro espaço", () => {
    expect(vizinhanca(m, "espaco:Peers")).not.toContain("shell:s2");
  });

  it("id que não existe devolve só ele mesmo", () => {
    expect(vizinhanca(m, "nada:x")).toEqual(["nada:x"]);
  });
});

// O painel do peers-deck deixava correr o tempo e ver os agentes nascendo e
// morrendo. Para isso toda entidade precisa saber quando nasceu e quando morreu.
describe("linha do tempo", () => {
  const T0 = Date.parse("2026-12-01T10:00:00.000Z");
  const comTempo = montaMapa({
    espacos: ["Peers"],
    shells: [shell({
      nasceu: T0,
      agentes: [
        { id: "ag1", tipo: "Explore", tarefa: "a", status: "concluido", nasceu: T0 + 60_000, morreu: T0 + 120_000 },
        { id: "ag2", tipo: "fork", tarefa: "b", status: "rodando", nasceu: T0 + 180_000 },
      ],
    })],
  });

  it("agente guarda nascimento e morte", () => {
    const a = comTempo.agentes.find((x) => x.id === "agente:ag1")!;
    expect(a.nasceu).toBe(T0 + 60_000);
    expect(a.morreu).toBe(T0 + 120_000);
  });

  it("agente que ainda trabalha não tem morte", () => {
    expect(comTempo.agentes.find((x) => x.id === "agente:ag2")!.morreu).toBeNull();
  });

  it("vivosEm mostra só quem existia naquele instante", () => {
    expect(vivosEm(comTempo, T0 + 30_000).map((e) => e.id)).not.toContain("agente:ag1");
    expect(vivosEm(comTempo, T0 + 90_000).map((e) => e.id)).toContain("agente:ag1");
    // Já morreu: sai do mapa naquele instante.
    expect(vivosEm(comTempo, T0 + 150_000).map((e) => e.id)).not.toContain("agente:ag1");
    expect(vivosEm(comTempo, T0 + 200_000).map((e) => e.id)).toContain("agente:ag2");
  });

  it("a janela da linha do tempo vai do primeiro ao último sinal", () => {
    expect(janelaDoTempo(comTempo)).toEqual({ de: T0, ate: T0 + 180_000 });
  });

  it("mapa vazio tem janela nula", () => {
    expect(janelaDoTempo(montaMapa({ espacos: [], shells: [] }))).toBeNull();
  });
});

// espaço → sessão → subagente → subsessão. A subsessão é o workflow, que tem
// agentes próprios: `<sessao>/subagents/workflows/wf_<id>/agent-<id>.jsonl`.
describe("hierarquia", () => {
  const m = montaMapa({
    espacos: ["Peers"],
    shells: [shell({
      agentes: [
        { id: "ag1", tipo: "Explore", tarefa: "a", status: "rodando" },
        { id: "ag2", tipo: "fork", tarefa: "b", status: "rodando", subsessao: "wf_0323" },
        { id: "ag3", tipo: "fork", tarefa: "c", status: "rodando", subsessao: "wf_0323" },
      ],
    })],
  });

  it("agente de workflow fica pendurado na subsessão, não no shell", () => {
    const sub = m.subsessoes.find((s) => s.id === "subsessao:wf_0323")!;
    expect(sub.shell).toEqual({ tipo: "shell", id: "shell:s1" });
    expect(sub.agentes.map((r) => r.id)).toEqual(["agente:ag2", "agente:ag3"]);
  });

  it("o shell lista só os agentes diretos dele", () => {
    expect(m.shells[0].agentes.map((r) => r.id)).toEqual(["agente:ag1"]);
  });

  it("filhosDe desce um nível por vez", () => {
    expect(filhosDe(m, "espaco:Peers").map((e) => e.id)).toEqual(["shell:s1"]);
    expect(filhosDe(m, "shell:s1").map((e) => e.id)).toEqual(["agente:ag1", "subsessao:wf_0323"]);
    expect(filhosDe(m, "subsessao:wf_0323").map((e) => e.id)).toEqual(["agente:ag2", "agente:ag3"]);
    expect(filhosDe(m, "agente:ag1")).toEqual([]);
  });
});

// Para abrir um projeto em outro espaço o mapa precisa saber onde ele mora.
describe("caminho do projeto e apelido do agente", () => {
  it("o projeto carrega a raiz no disco", () => {
    const m = montaMapa({
      espacos: ["Peers"],
      shells: [shell({ projeto_caminho: "/Users/gs/Projects/peers-deck" })],
    });
    expect(m.projetos[0].caminho).toBe("/Users/gs/Projects/peers-deck");
  });

  it("sem caminho o projeto ainda existe, só não dá para abrir", () => {
    expect(montaMapa({ espacos: ["Peers"], shells: [shell()] }).projetos[0].caminho).toBe("");
  });

  // O apelido não reescreve o transcript: o log do agente é o que ele fez, e
  // mexer nisso seria falsificar história.
  it("apelido troca o nome mostrado, sem tocar na tarefa", () => {
    const m = montaMapa({
      espacos: ["Peers"], shells: [shell()],
      apelidos: { "agente:ag1": "Caçador de bug" },
    });
    const a = m.agentes[0];
    expect(a.nome).toBe("Caçador de bug");
    expect(a.tarefa).toBe("Arruma o modal");
  });

  it("sem apelido vale a tarefa", () => {
    expect(montaMapa({ espacos: ["Peers"], shells: [shell()] }).agentes[0].nome).toBe("Arruma o modal");
  });
});
