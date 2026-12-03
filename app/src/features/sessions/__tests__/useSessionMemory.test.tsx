import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invokeMock } from "../../../test/bridge-mocks";
import { REFRESH_MS, useSessionMemory } from "../useSessionMemory";

function Sonda() {
  const m = useSessionMemory();
  return <div data-testid="n">{Object.keys(m).length}</div>;
}

/** Deixa a aba escondida, como o macOS faz quando a janela some. */
function escondeAba(escondida: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => escondida });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  invokeMock.mockImplementation(async () => []);
  escondeAba(false);
});
afterEach(() => { vi.useRealTimers(); escondeAba(false); });

describe("useSessionMemory", () => {
  it("mede enquanto a janela está à vista", async () => {
    render(<Sonda />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("session_metrics", { sessionId: undefined }));
    invokeMock.mockClear();
    vi.advanceTimersByTime(REFRESH_MS + 10);
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
  });

  // Medir uma janela que ninguem esta olhando custa 250ms de `ps` por volta.
  it("janela escondida não mede nada", async () => {
    render(<Sonda />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    escondeAba(true);
    invokeMock.mockClear();
    vi.advanceTimersByTime(REFRESH_MS * 3);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("voltando à vista, mede na hora", async () => {
    render(<Sonda />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    escondeAba(true);
    invokeMock.mockClear();
    escondeAba(false);
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
  });
});
