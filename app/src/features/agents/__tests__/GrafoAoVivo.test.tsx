import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../i18n";
import { invokeMock } from "../../../test/bridge-mocks";
import GrafoAoVivo, { INTERVALO_MS } from "../GrafoAoVivo";

const agora = Date.now();
const ev = (over: Record<string, unknown> = {}) => ({
  t: agora, k: "editou", de: "ag:a1", para: "arq:src/App.tsx",
  x: "src/App.tsx", sessao: "s1", projeto: "peers-deck", ...over,
});

const resposta = (eventos: unknown[]) => ({ eventos, fontes: 3, total: eventos.length });

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { vi.useRealTimers(); });

describe("GrafoAoVivo", () => {
  it("inativo não busca nada", () => {
    invokeMock.mockClear();
    render(<GrafoAoVivo ativo={false} />);
    expect(invokeMock).not.toHaveBeenCalledWith("agent_live_events", expect.anything());
  });

  it("mostra os eventos no feed", async () => {
    invokeMock.mockImplementation(async () => resposta([ev(), ev({ k: "rodou", para: null, x: "npm test" })]));
    render(<GrafoAoVivo ativo />);
    const feed = await screen.findByTestId("grafo-feed");
    await waitFor(() => expect(within(feed).getByText("npm test")).toBeInTheDocument());
    expect(within(feed).getByText("src/App.tsx")).toBeInTheDocument();
  });

  it("desenha um nó por ponta da aresta", async () => {
    invokeMock.mockImplementation(async () => resposta([ev()]));
    const { container } = render(<GrafoAoVivo ativo />);
    await waitFor(() => expect(container.querySelectorAll("circle").length).toBe(2));
  });

  // Sem cursor o painel pediria tudo de novo a cada 1,5s.
  it("a segunda busca pede só o que veio depois", async () => {
    invokeMock.mockImplementation(async () => resposta([ev({ t: agora })]));
    render(<GrafoAoVivo ativo />);
    await screen.findByText("src/App.tsx");
    invokeMock.mockClear();
    vi.advanceTimersByTime(INTERVALO_MS + 10);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("agent_live_events", { desde: agora }));
  });

  it("filtra por projeto", async () => {
    invokeMock.mockImplementation(async () => resposta([
      ev({ x: "do peers" }),
      ev({ x: "do insanos", projeto: "insanos-app", de: "ag:a2", para: null, k: "rodou" }),
    ]));
    render(<GrafoAoVivo ativo />);
    await screen.findByText("do insanos");
    fireEvent.change(screen.getByRole("combobox", { name: /projeto/i }), { target: { value: "insanos-app" } });
    await waitFor(() => expect(screen.queryByText("do peers")).toBeNull());
  });

  it("filtra por sessão", async () => {
    invokeMock.mockImplementation(async () => resposta([
      ev({ k: "pediu", de: "dono", para: "sessao:s1", x: "pedido da um" }),
      ev({ k: "pediu", de: "dono", para: "sessao:s2", x: "pedido da dois", sessao: "s2" }),
    ]));
    render(<GrafoAoVivo ativo />);
    await screen.findByText("pedido da dois");
    fireEvent.change(screen.getByRole("combobox", { name: /sessão/i }), { target: { value: "s1" } });
    await waitFor(() => expect(within(screen.getByTestId("grafo-feed")).queryByText("pedido da dois")).toBeNull());
    expect(within(screen.getByTestId("grafo-feed")).getByText("pedido da um")).toBeInTheDocument();
  });

  it("filtra por grupo de agentes", async () => {
    invokeMock.mockImplementation(async () => resposta([
      ev({ x: "do explore", grupo: "Explore" }),
      ev({ x: "do dev", de: "ag:a2", grupo: "dev-senior", k: "rodou", para: null }),
    ]));
    render(<GrafoAoVivo ativo />);
    await screen.findByText("do dev");
    fireEvent.change(screen.getByRole("combobox", { name: /grupo/i }), { target: { value: "Explore" } });
    await waitFor(() => expect(screen.queryByText("do dev")).toBeNull());
  });

  it("trocar de projeto limpa a sessão de outro projeto", async () => {
    invokeMock.mockImplementation(async () => resposta([
      ev({ x: "do peers" }),
      ev({ x: "do insanos", projeto: "insanos-app", sessao: "s9", de: "ag:a2", para: null, k: "rodou" }),
    ]));
    render(<GrafoAoVivo ativo />);
    await screen.findByText("do insanos");
    fireEvent.change(screen.getByRole("combobox", { name: /sessão/i }), { target: { value: "s9" } });
    fireEvent.change(screen.getByRole("combobox", { name: /projeto/i }), { target: { value: "peers-deck" } });
    await waitFor(() => expect(screen.getByText("do peers")).toBeInTheDocument());
    expect((screen.getByRole("combobox", { name: /sessão/i }) as HTMLSelectElement).value).toBe("");
  });

  it("conta os agentes vivos por projeto", async () => {
    invokeMock.mockImplementation(async () => resposta([
      ev({ k: "delegou", de: "sessao:s1", para: "ag:a1", x: "Arruma o modal" }),
      ev({ k: "editou", de: "ag:a1", para: "arq:x.ts", x: "x.ts" }),
    ]));
    render(<GrafoAoVivo ativo />);
    await waitFor(() => expect(screen.getByTestId("vivos-peers-deck")).toHaveTextContent("peers-deck"));
  });

  it("erro na leitura aparece", async () => {
    invokeMock.mockImplementation(async () => { throw new Error("transcript sumiu"); });
    render(<GrafoAoVivo ativo />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/transcript sumiu/);
  });

  it("sem evento nenhum, avisa que está esperando", async () => {
    invokeMock.mockImplementation(async () => resposta([]));
    render(<GrafoAoVivo ativo />);
    const feed = await screen.findByTestId("grafo-feed");
    await waitFor(() => expect(feed).toHaveTextContent(/esperando|waiting/i));
  });
});
