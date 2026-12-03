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
