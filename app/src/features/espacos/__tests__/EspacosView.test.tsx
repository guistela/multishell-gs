import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "../../../i18n";
import { invokeMock } from "../../../test/bridge-mocks";
import EspacosView from "../EspacosView";
import type { MapaDeEspacos } from "../../../types";

const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const r = (tipo: string, id: string) => ({ tipo, id }) as never;

const MAPA: MapaDeEspacos = {
  espacos: [{ tipo: "espaco", id: "espaco:Peers", nome: "Peers", nasceu: T0, morreu: null,
    projetos: [r("projeto", "projeto:peers-deck")], shells: [r("shell", "shell:s1")], citadoPor: [] }],
  projetos: [{ tipo: "projeto", id: "projeto:peers-deck", nome: "peers-deck", caminho: "/Users/gs/Projects/peers-deck", nasceu: T0, morreu: null,
    espacos: [r("espaco", "espaco:Peers")], citadoPor: [r("espaco", "espaco:Peers")] }],
  shells: [{ tipo: "shell", id: "shell:s1", nome: "shell s1", nasceu: T0, morreu: null,
    espaco: r("espaco", "espaco:Peers"), projeto: r("projeto", "projeto:peers-deck"),
    agentes: [r("agente", "agente:ag1")], subsessoes: [r("subsessao", "subsessao:wf_1")], citadoPor: [] }],
  agentes: [
    { tipo: "agente", id: "agente:ag1", nome: "Mapear rotas", nasceu: T0 + 60_000, morreu: null,
      papel: "Explore", tarefa: "mapear as rotas do app", status: "rodando",
      dono: r("shell", "shell:s1"), arquivos: [], citadoPor: [] },
    { tipo: "agente", id: "agente:ag2", nome: "Parte A", nasceu: T0 + 600_000, morreu: null,
      papel: "workflow-subagent", tarefa: "revisar a parte A do plano", status: "rodando",
      dono: r("subsessao", "subsessao:wf_1"), arquivos: [], citadoPor: [] },
  ],
  subsessoes: [{ tipo: "subsessao", id: "subsessao:wf_1", nome: "wf_1", nasceu: T0 + 600_000, morreu: null,
    shell: r("shell", "shell:s1"), agentes: [r("agente", "agente:ag2")], citadoPor: [] }],
  arquivos: [],
  janela: { de: T0, ate: T0 + 900_000 },
  mencoes: [],
  total: 6,
};

const FILA = [
  { id: "n1", tipo: "pergunta" as const, espaco: "Peers", sessao: "s1",
    titulo: "Permitir Bash?", corpo: "rm -rf /tmp/x", em: T0, opcoes: ["Permitir", "Negar"], urgente: true },
];

const CUSTOS = {
  total: { entrada: 1000, saida: 2000, cache_leitura: 500_000, cache_escrita: 0, pensamento: 0,
    tokens: 503_000, custo: 1.23, economia_cache: 2.25, por_modelo: { "claude-opus-5-5": { tokens: 503_000, custo: 1.23 } } },
  porAgente: { ag1: { entrada: 1000, saida: 2000, cache_leitura: 500_000, cache_escrita: 0, pensamento: 0,
    tokens: 503_000, custo: 1.23, economia_cache: 2.25, por_modelo: {} } },
  porSessao: {},
};

function monta(over: Partial<Record<string, unknown>> = {}) {
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === "espaco_mapa") return over.mapa !== undefined ? over.mapa : MAPA;
    if (cmd === "inbox_fila") return over.fila !== undefined ? over.fila : FILA;
    if (cmd === "agent_custos") return over.custos !== undefined ? over.custos : CUSTOS;
    if (cmd === "agent_live_events") {
      return over.aoVivo !== undefined ? over.aoVivo : { eventos: [], fontes: 0, total: 0 };
    }
    return undefined;
  });
  return render(<EspacosView open onClose={vi.fn()} />);
}

const vaPara = (nome: RegExp) => fireEvent.click(screen.getByRole("tab", { name: nome }));
/** O filtro de espaço tem <option> com o mesmo texto dos nós: a busca precisa
 *  ficar dentro do canvas para não casar com ele. */
const noCanvas = () => within(document.querySelector(".esp-camada") as HTMLElement);

describe("EspacosView", () => {
  it("fechado não busca nada", () => {
    invokeMock.mockClear();
    render(<EspacosView open={false} onClose={vi.fn()} />);
    expect(invokeMock).not.toHaveBeenCalledWith("espaco_mapa", expect.anything());
  });

  it("abre na Organização e desenha a hierarquia inteira", async () => {
    const { container } = monta();
    await waitFor(() => expect(container.querySelectorAll(".esp-no").length).toBeGreaterThan(3));
    const c = noCanvas();
    expect(c.getByText("Peers")).toBeInTheDocument();
    expect(c.getByText("shell s1")).toBeInTheDocument();
    expect(c.getByText("Mapear rotas")).toBeInTheDocument();
    // subsessão e o agente dentro dela
    expect(c.getByText("wf_1")).toBeInTheDocument();
    expect(c.getByText("Parte A")).toBeInTheDocument();
  });

  it("a aba Inbox mostra a fila com o selo", async () => {
    monta();
    await screen.findByText("shell s1");
    vaPara(/inbox/i);
    expect(await screen.findByText("Permitir Bash?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Permitir" })).toBeInTheDocument();
  });

  it("responder a pergunta chama o main", async () => {
    monta();
    await screen.findByText("shell s1");
    vaPara(/inbox/i);
    fireEvent.click(await screen.findByRole("button", { name: "Permitir" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("notification_answer", { id: "n1", answer: "Permitir" }));
  });

  it("a aba Custos mostra o que o cache economizou", async () => {
    monta();
    await screen.findByText("shell s1");
    vaPara(/custos/i);
    expect(await screen.findByText("US$ 2.25")).toBeInTheDocument();
    expect(screen.getByText("Mapear rotas")).toBeInTheDocument();
  });

  it("clicar no nó e ir em Referências mostra os blocos tipados", async () => {
    monta();
    await screen.findByText("shell s1");
    const alvo = noCanvas().getByText("Peers");
    fireEvent.mouseDown(alvo);
    fireEvent.mouseUp(window);
    vaPara(/referências/i);
    await waitFor(() => expect(screen.getByText("Ref<projeto>[]")).toBeInTheDocument());
    // O contrato aparece sempre e declara o backlink como derivado.
    expect(screen.getByText(/citadoPor: readonly Ref<Entidade>\[\]/)).toBeInTheDocument();
  });

  // O grafo tem que descer até o último nível: espaço, sessão, subsessão, agente.
  it("o grafo desce até os subagentes e as subsessões", async () => {
    monta();
    await screen.findByText("shell s1");
    vaPara(/grafo/i);
    const c = () => within(document.querySelector(".esp-camada") as HTMLElement);
    await waitFor(() => expect(c().getByText("Mapear rotas")).toBeInTheDocument());
    expect(c().getByText("wf_1")).toBeInTheDocument();
    expect(c().getByText("Parte A")).toBeInTheDocument();
  });

  // Bloco "Citado por" só existe quando há backlink. O espaço Peers não tem;
  // o projeto tem, porque o espaço o cita.
  it("o bloco de backlinks aparece em quem é citado", async () => {
    monta();
    await screen.findByText("shell s1");
    vaPara(/grafo/i);
    const projeto = await within(document.querySelector(".esp-camada") as HTMLElement)
      .findByText("peers-deck");
    fireEvent.mouseDown(projeto);
    fireEvent.mouseUp(window);
    vaPara(/referências/i);
    await waitFor(() => expect(screen.getByText("readonly Ref<Entidade>[]")).toBeInTheDocument());
    expect(screen.getByText("derivado, nunca escrito à mão")).toBeInTheDocument();
  });

  // O agente nasce depois do shell. Na primeira fatia ele ainda não existe.
  it("a linha do tempo faz o agente nascer", async () => {
    monta();
    await screen.findByText("Mapear rotas");
    const barra = screen.getByRole("slider");
    Object.defineProperty(barra, "getBoundingClientRect", {
      value: () => ({ left: 0, width: 1000, top: 0, height: 34, right: 1000, bottom: 34, x: 0, y: 0, toJSON: () => "" }),
    });
    fireEvent.mouseDown(barra, { clientX: 0 });
    await waitFor(() => expect(noCanvas().queryByText("Mapear rotas")).toBeNull());
    expect(noCanvas().getByText("Peers")).toBeInTheDocument();
  });

  it("troca o algoritmo de layout", async () => {
    monta();
    await screen.findByText("shell s1");
    const forca = screen.getByRole("button", { name: "Força" });
    fireEvent.click(forca);
    expect(forca).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("shell s1")).toBeInTheDocument();
  });

  it("filtra por espaço", async () => {
    monta();
    await screen.findByText("shell s1");
    fireEvent.change(screen.getByRole("combobox", { name: /espaço/i }), { target: { value: "Peers" } });
    await waitFor(() => expect(noCanvas().getByText("shell s1")).toBeInTheDocument());
  });

  it("o grafo tem o botão de grafo local", async () => {
    monta();
    await screen.findByText("shell s1");
    vaPara(/grafo/i);
    expect(await screen.findByRole("button", { name: "Grafo local" })).toBeInTheDocument();
  });

  it("erro na leitura aparece em vez de tela branca", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "espaco_mapa") throw new Error("transcript sumiu");
      return undefined;
    });
    render(<EspacosView open onClose={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/transcript sumiu/);
  });

  it("Escape fecha", async () => {
    const onClose = vi.fn();
    invokeMock.mockImplementation(async () => undefined);
    render(<EspacosView open onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

// As tres acoes que faltavam no main. Antes a tela avisava que nao existiam.
describe("EspacosView — camada viva", () => {
  it("mostra o último ato do agente e faz o cartão respirar", async () => {
    const agora = Date.now();
    monta({ aoVivo: { fontes: 1, total: 1, eventos: [
      { t: agora - 1000, k: "editou", de: "ag:ag1", para: "arq:/a/rotas.ts",
        x: "rotas.ts", sessao: "s1", projeto: "multishell" },
    ] } });

    await waitFor(() => expect(noCanvas().getByText("rotas.ts")).toBeInTheDocument());
    expect(noCanvas().getByText("editou")).toBeInTheDocument();
    expect(document.querySelectorAll(".esp-no .respiro").length).toBeGreaterThan(0);
  });

  it("sem evento nenhum, o agente aparece quieto", async () => {
    monta();
    await waitFor(() => expect(noCanvas().getAllByText("quieto").length).toBeGreaterThan(0));
    expect(document.querySelector(".esp-no .respiro")).toBeNull();
  });
});

describe("EspacosView — ações nos shells", () => {
  it("renomear o agente chama o main e recarrega", async () => {
    monta();
    const nome = await screen.findByText("Mapear rotas");
    fireEvent.doubleClick(nome);
    nome.textContent = "Caçador de bug";
    fireEvent.blur(nome);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("agente_renomear",
        { id: "agente:ag1", nome: "Caçador de bug" }));
  });

  it("passar a tarefa manda o texto para o shell escolhido", async () => {
    const comDois: MapaDeEspacos = {
      ...MAPA,
      shells: [...MAPA.shells, { ...MAPA.shells[0], id: "shell:s2", nome: "shell s2",
        agentes: [], subsessoes: [] }],
      espacos: [{ ...MAPA.espacos[0], shells: [r("shell", "shell:s1"), r("shell", "shell:s2")] }],
    };
    monta({ mapa: comDois });
    const nome = await screen.findByText("Mapear rotas");
    // Cada agente tem o seu seletor: o certo é o do card deste agente.
    const card = nome.closest(".esp-no") as HTMLElement;
    fireEvent.change(within(card).getByRole("combobox", { name: /passar para/i }),
      { target: { value: "s2" } });
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("shell_passar_tarefa",
        { sessionId: "s2", texto: "mapear as rotas do app" }));
  });

  it("falar com o shell escreve no terminal dele", async () => {
    monta();
    await screen.findByText("shell s1");
    fireEvent.click(screen.getByRole("button", { name: "Falar" }));
    const campo = await screen.findByPlaceholderText(/escreva para este shell/i);
    fireEvent.change(campo, { target: { value: "roda os testes" } });
    fireEvent.keyDown(campo, { key: "Enter" });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("pty_write",
      expect.objectContaining({ sessionId: "s1" })));
  });

  it("abrir o projeto em outro espaço cria terminal na pasta dele", async () => {
    const addSession = vi.fn();
    const store = await import("../../../store");
    vi.spyOn(store.useAppStore, "getState").mockReturnValue({
      spaces: [{ id: "e1", name: "Opin" }], addSession,
    } as never);
    monta();
    await screen.findByText("shell s1");
    fireEvent.click(screen.getByRole("tab", { name: /grafo/i }));
    const abrir = await screen.findByRole("combobox", { name: /abrir em/i });
    fireEvent.change(abrir, { target: { value: "e1" } });
    await waitFor(() => expect(addSession).toHaveBeenCalledWith(
      { space_id: "e1", cwd: "/Users/gs/Projects/peers-deck", title: "peers-deck" }));
  });
});
