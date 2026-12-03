import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "../../../i18n";
import { invokeMock } from "../../../test/bridge-mocks";
import AgentsDashboard from "../AgentsDashboard";

const sub = (over: Partial<Record<string, unknown>> = {}) => ({
  id: "t1", agente_id: "ag1", espaco: "Peers", projeto: "peers-deck", sessao: "s1",
  tipo: "Explore", tarefa: "Mapear rotas", branch: "main",
  inicio: "2026-11-26T10:00:00.000Z", fim: null, status: "rodando",
  duracao_ms: null, chamadas: 12, ultimo_sinal: "2026-11-26T10:05:00.000Z", ferramentas: [],
  ...over,
});

const resposta = (subagentes: unknown[]) => ({
  subagentes, geradoEm: "2026-11-26T10:06:00.000Z", arquivos: 3, lidos: 3,
  resumo: { totais: { total: subagentes.length, rodando: 0, concluido: 0, falhou: 0 }, porProjeto: [], porEspaco: [], porTipo: [] },
});

/** O painel abre no grafo ao vivo. A lista e a outra aba. */
function monta(subagentes: unknown[]) {
  invokeMock.mockImplementation(async (cmd: string) =>
    cmd === "agent_activity" ? resposta(subagentes)
      : cmd === "agent_live_events" ? { eventos: [], fontes: 0, total: 0 }
      : undefined);
  const r = render(<AgentsDashboard open onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: /lista|list/i }));
  return r;
}

describe("AgentsDashboard", () => {
  it("fechado não busca nada", () => {
    invokeMock.mockClear();
    render(<AgentsDashboard open={false} onClose={vi.fn()} />);
    expect(invokeMock).not.toHaveBeenCalledWith("agent_activity", expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith("agent_live_events", expect.anything());
  });

  it("abre no grafo ao vivo", () => {
    invokeMock.mockImplementation(async () => ({ eventos: [], fontes: 0, total: 0 }));
    render(<AgentsDashboard open onClose={vi.fn()} />);
    expect(screen.getByRole("tab", { name: /ao vivo|live/i })).toHaveAttribute("aria-selected", "true");
  });

  it("lista os subagentes com projeto, tipo e tarefa", async () => {
    monta([sub(), sub({ id: "t2", agente_id: "ag2", projeto: "insanos-app", espaco: "Insa App", tipo: "fork", tarefa: "Corrigir modal" })]);
    expect(await screen.findByText("Mapear rotas")).toBeInTheDocument();
    expect(screen.getByText("Corrigir modal")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(3); // cabeçalho + 2
  });

  it("filtra por projeto", async () => {
    monta([sub(), sub({ id: "t2", agente_id: "ag2", projeto: "insanos-app", tarefa: "Corrigir modal" })]);
    await screen.findByText("Mapear rotas");
    fireEvent.change(screen.getByRole("combobox", { name: /projeto/i }), { target: { value: "insanos-app" } });
    await waitFor(() => expect(screen.queryByText("Mapear rotas")).toBeNull());
    expect(screen.getByText("Corrigir modal")).toBeInTheDocument();
  });

  it("filtra por status", async () => {
    monta([sub(), sub({ id: "t2", agente_id: "ag2", status: "concluido", tarefa: "Já acabou", fim: "2026-11-26T10:02:00.000Z", duracao_ms: 120000 })]);
    await screen.findByText("Mapear rotas");
    fireEvent.change(screen.getByRole("combobox", { name: /estado/i }), { target: { value: "concluido" } });
    await waitFor(() => expect(screen.queryByText("Mapear rotas")).toBeNull());
    expect(screen.getByText("Já acabou")).toBeInTheDocument();
  });

  it("filtra por espaço", async () => {
    monta([sub(), sub({ id: "t2", agente_id: "ag2", espaco: "Insa App", tarefa: "Corrigir modal" })]);
    await screen.findByText("Mapear rotas");
    fireEvent.change(screen.getByRole("combobox", { name: /espaço/i }), { target: { value: "Insa App" } });
    await waitFor(() => expect(screen.queryByText("Mapear rotas")).toBeNull());
  });

  it("conta quantos trabalham em cada projeto", async () => {
    monta([sub(), sub({ id: "t2", agente_id: "ag2" }), sub({ id: "t3", agente_id: "ag3", projeto: "insanos-app", status: "concluido" })]);
    const resumo = await screen.findByTestId("resumo-projetos");
    const linha = within(resumo).getByTestId("fatia-peers-deck");
    expect(linha).toHaveTextContent("peers-deck");
    expect(linha).toHaveTextContent("2");
  });

  it("mostra quantas ferramentas o agente já chamou", async () => {
    monta([sub({ chamadas: 78 })]);
    expect(await screen.findByText("78")).toBeInTheDocument();
  });

  it("avisa quando o agente está sem sinal há muito tempo", async () => {
    monta([sub({ ultimo_sinal: "2026-11-01T10:00:00.000Z" })]);
    expect(await screen.findByTestId("sem-sinal-t1")).toBeInTheDocument();
  });

  it("erro na leitura aparece em vez de tela branca", async () => {
    invokeMock.mockImplementation(async () => { throw new Error("disco sumiu"); });
    render(<AgentsDashboard open onClose={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/disco sumiu/);
  });

  it("Escape fecha", async () => {
    const onClose = vi.fn();
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === "agent_activity" ? resposta([sub()]) : { eventos: [], fontes: 0, total: 0 });
    render(<AgentsDashboard open onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
