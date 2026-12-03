import { render } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markOutput, resetActivity, useAgentState, useAgentStates } from "../agentActivity";

let renders = 0;
function Sonda({ sessions }: { sessions: Array<{ id: string; harness_running: boolean }> }) {
  renders += 1;
  const estados = useAgentStates(sessions);
  return <div data-testid="e">{JSON.stringify(estados)}</div>;
}

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); resetActivity(); renders = 0; });
afterEach(() => { vi.useRealTimers(); });

const sessoes = [{ id: "s1", harness_running: true }, { id: "s2", harness_running: true }];

describe("useAgentStates", () => {
  // Com 28 sessoes montadas, redesenhar duas vezes por segundo sem motivo e o
  // que faz a janela engasgar enquanto os agentes trabalham.
  it("estado parado não redesenha nada", () => {
    render(<Sonda sessions={sessoes} />);
    const antes = renders;
    act(() => { vi.advanceTimersByTime(5000); });
    expect(renders).toBe(antes);
  });

  it("estado que muda redesenha", () => {
    render(<Sonda sessions={sessoes} />);
    const antes = renders;
    act(() => { markOutput("s1"); vi.advanceTimersByTime(600); });
    expect(renders).toBeGreaterThan(antes);
  });

  it("continua entregando o estado certo", () => {
    markOutput("s1");
    const { getByTestId } = render(<Sonda sessions={sessoes} />);
    const e = JSON.parse(getByTestId("e").textContent!);
    expect(e).toEqual({ s1: "working", s2: "idle" });
  });
});

let rendersUm = 0;
function SondaUm({ id, rodando }: { id: string; rodando: boolean }) {
  rendersUm += 1;
  const e = useAgentState(id, rodando);
  return <div data-testid="u">{e}</div>;
}

describe("useAgentState", () => {
  beforeEach(() => { rendersUm = 0; });

  // Cada linha da sidebar tinha o proprio timer de 500ms. Com 28 sessoes isso
  // eram 56 redesenhos por segundo, quase todos sem mudanca nenhuma.
  it("sem mudança, não redesenha", () => {
    render(<SondaUm id="s9" rodando />);
    const antes = rendersUm;
    act(() => { vi.advanceTimersByTime(5000); });
    expect(rendersUm).toBe(antes);
  });

  it("harness desligado nem liga o relógio", () => {
    const { getByTestId } = render(<SondaUm id="s9" rodando={false} />);
    expect(getByTestId("u").textContent).toBe("off");
    const antes = rendersUm;
    act(() => { vi.advanceTimersByTime(5000); });
    expect(rendersUm).toBe(antes);
  });

  it("mudança redesenha", () => {
    render(<SondaUm id="s9" rodando />);
    const antes = rendersUm;
    act(() => { markOutput("s9"); vi.advanceTimersByTime(600); });
    expect(rendersUm).toBeGreaterThan(antes);
  });
});
