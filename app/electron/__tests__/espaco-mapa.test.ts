import { describe, expect, it } from "vitest";
import { montaDepsDoMapa } from "../espaco-mapa";
import { montaMapa } from "../espaco-grafo";
import type { SubagenteCompleto } from "../agent-scan";
import type { Evento } from "../agent-events";

const sub = (over: Partial<SubagenteCompleto> = {}): SubagenteCompleto => ({
  id: "t1", agente_id: "ag1", espaco: "Peers", projeto: "peers-deck", sessao: "s1",
  tipo: "Explore", tarefa: "Mapear rotas", branch: "main",
  inicio: "2026-12-01T10:00:00.000Z", fim: null, status: "rodando", duracao_ms: null,
  chamadas: 5, ultimo_sinal: "2026-12-01T10:05:00.000Z", ferramentas: [], subsessao: null,
  projeto_caminho: "/Users/gs/Projects/peers-deck", ...over,
});

const ev = (over: Partial<Evento> = {}): Evento => ({
  t: Date.parse("2026-12-01T10:02:00.000Z"), k: "editou", de: "ag:ag1",
  para: "arq:src/App.tsx", x: "src/App.tsx", sessao: "s1", projeto: "peers-deck", ...over,
});

describe("montaDepsDoMapa", () => {
  it("agrupa os subagentes por sessão, uma sessão por shell", () => {
    const d = montaDepsDoMapa({ espacos: ["Peers"], subagentes: [sub(), sub({ id: "t2", agente_id: "ag2" })], eventos: [] });
    expect(d.shells).toHaveLength(1);
    expect(d.shells[0].agentes.map((a) => a.id)).toEqual(["ag1", "ag2"]);
  });

  it("sessões diferentes viram shells diferentes", () => {
    const d = montaDepsDoMapa({
      espacos: ["Peers"], eventos: [],
      subagentes: [sub(), sub({ sessao: "s2", agente_id: "ag2" })],
    });
    expect(d.shells.map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  it("o nascimento do agente vem do início da chamada", () => {
    const d = montaDepsDoMapa({ espacos: ["Peers"], subagentes: [sub()], eventos: [] });
    expect(d.shells[0].agentes[0].nasceu).toBe(Date.parse("2026-12-01T10:00:00.000Z"));
  });

  // Agente que ainda trabalha não morreu. Marcar morte aqui apagaria ele do
  // mapa na hora em que a linha do tempo passasse.
  it("agente rodando não tem morte", () => {
    const d = montaDepsDoMapa({ espacos: ["Peers"], subagentes: [sub()], eventos: [] });
    expect(d.shells[0].agentes[0].morreu).toBeNull();
  });

  it("agente concluído morre no fim dele", () => {
    const d = montaDepsDoMapa({
      espacos: ["Peers"], eventos: [],
      subagentes: [sub({ status: "concluido", fim: "2026-12-01T10:09:00.000Z" })],
    });
    expect(d.shells[0].agentes[0].morreu).toBe(Date.parse("2026-12-01T10:09:00.000Z"));
  });

  it("os arquivos saem dos eventos, por agente", () => {
    const d = montaDepsDoMapa({ espacos: ["Peers"], subagentes: [sub()], eventos: [ev()] });
    expect(d.shells[0].agentes[0].arquivos).toEqual(["src/App.tsx"]);
  });

  it("arquivo lido pelo shell fica no shell, não no agente", () => {
    const d = montaDepsDoMapa({
      espacos: ["Peers"], subagentes: [sub()],
      eventos: [ev({ de: "sessao:s1", para: "arq:docs/README.md", x: "docs/README.md" })],
    });
    expect(d.shells[0].arquivos).toEqual(["docs/README.md"]);
  });

  it("evento sem alvo não vira arquivo", () => {
    const d = montaDepsDoMapa({
      espacos: ["Peers"], subagentes: [sub()],
      eventos: [ev({ k: "rodou", para: null, x: "npm test" })],
    });
    expect(d.shells[0].agentes[0].arquivos).toEqual([]);
  });

  it("a subsessão do varredor chega no mapa", () => {
    const d = montaDepsDoMapa({
      espacos: ["Peers"], eventos: [],
      subagentes: [sub({ subsessao: "wf_0323" })],
    });
    const m = montaMapa(d);
    expect(m.subsessoes.map((s) => s.nome)).toEqual(["wf_0323"]);
    expect(m.shells[0].agentes).toEqual([]);
  });

  it("espaço sem subagente nenhum continua no mapa", () => {
    const d = montaDepsDoMapa({ espacos: ["Peers", "Vazio"], subagentes: [], eventos: [] });
    expect(d.espacos).toEqual(["Peers", "Vazio"]);
    expect(d.shells).toEqual([]);
  });

  it("o mapa inteiro se monta a partir disto", () => {
    const m = montaMapa(montaDepsDoMapa({
      espacos: ["Peers"], subagentes: [sub()], eventos: [ev()],
    }));
    expect(m.espacos[0].shells).toHaveLength(1);
    expect(m.arquivos.map((a) => a.nome)).toEqual(["App.tsx"]);
  });
});
