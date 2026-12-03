import { describe, expect, it } from "vitest";
import { daSessao, doAgente, novaSessao, novoRun, relativo } from "../agent-events";

const ctx = { sessao: "s1", projeto: "peers-deck", raiz: "/Users/gs/Projects/peers-deck" };
const T = "2026-11-26T17:00:00.000Z";
const ms = Date.parse(T);

describe("relativo", () => {
  it("corta a raiz do projeto", () => {
    expect(relativo("/Users/gs/Projects/peers-deck/src/App.tsx", ctx.raiz)).toBe("src/App.tsx");
  });

  // Worktree de agente é o mesmo arquivo do projeto. Sem cortar, cada agente
  // criaria um nó próprio para o mesmo arquivo e o grafo viraria sopa.
  it("tira o worktree do agente", () => {
    expect(relativo("/Users/gs/Projects/peers-deck/.claude/worktrees/agent-a1/src/App.tsx", ctx.raiz))
      .toBe("src/App.tsx");
  });

  it("arquivo fora do projeto fica marcado como fora", () => {
    expect(relativo("/tmp/outro/x.txt", ctx.raiz)).toBe("fora/outro/x.txt");
  });

  it("caminho vazio não quebra", () => {
    expect(relativo("", ctx.raiz)).toBe("fora/");
  });
});

/** Linha de transcript de um subagente. */
const doAg = (type: string, content: unknown, extra: Record<string, unknown> = {}) =>
  ({ type, timestamp: T, message: { content, ...extra } });

describe("doAgente", () => {
  // O grupo é o tipo do agente (Explore, dev-senior…). O grafo filtra por ele.
  it("todo evento do agente leva o grupo dele", () => {
    const run = novoRun("ag1", { agentType: "dev-senior", description: "Arruma o modal" });
    const ev = [
      ...doAgente(doAg("user", [{ type: "text", text: "faça isso" }]), run, ctx),
      ...doAgente(doAg("assistant", [{ type: "tool_use", name: "Edit", input: { file_path: `${ctx.raiz}/a.ts` } }]), run, ctx),
    ];
    expect(ev.map((e) => e.grupo)).toEqual(["dev-senior", "dev-senior"]);
  });

  it("o primeiro turno do agente é a delegação da sessão para ele", () => {
    const run = novoRun("ag1", { agentType: "dev-senior", description: "Arruma o modal" });
    const ev = doAgente(doAg("user", [{ type: "text", text: "faça isso" }]), run, ctx);
    expect(ev[0]).toMatchObject({ k: "delegou", de: "sessao:s1", para: "ag:ag1", x: "Arruma o modal", t: ms });
  });

  it("Edit vira aresta do agente para o arquivo", () => {
    const run = novoRun("ag1", { agentType: "dev-senior" });
    run.t0 = ms;
    const ev = doAgente(doAg("assistant", [{ type: "tool_use", name: "Edit", input: { file_path: `${ctx.raiz}/src/App.tsx` } }]), run, ctx);
    expect(ev[0]).toMatchObject({ k: "editou", de: "ag:ag1", para: "arq:src/App.tsx", x: "src/App.tsx" });
  });

  it("Read é leitura, não edição", () => {
    const run = novoRun("ag1", {}); run.t0 = ms;
    const ev = doAgente(doAg("assistant", [{ type: "tool_use", name: "Read", input: { file_path: `${ctx.raiz}/a.ts` } }]), run, ctx);
    expect(ev[0].k).toBe("leu");
  });

  it("git commit vira commitou, o resto do Bash vira rodou", () => {
    const run = novoRun("ag1", {}); run.t0 = ms;
    const commit = doAgente(doAg("assistant", [{ type: "tool_use", name: "Bash", input: { command: "git commit -m x", description: "Grava" } }]), run, ctx);
    expect(commit[0].k).toBe("commitou");
    const outro = doAgente(doAg("assistant", [{ type: "tool_use", name: "Bash", input: { command: "ls -la", description: "Lista" } }]), run, ctx);
    expect(outro[0]).toMatchObject({ k: "rodou", x: "Lista" });
  });

  // Segredo não pode vazar para o painel. Só a descricao e o nome do programa.
  it("nunca guarda o comando do Bash", () => {
    const run = novoRun("ag1", {}); run.t0 = ms;
    const ev = doAgente(doAg("assistant", [{ type: "tool_use", name: "Bash", input: { command: "curl -H 'Authorization: Bearer SEGREDO' x" } }]), run, ctx);
    expect(JSON.stringify(ev)).not.toContain("SEGREDO");
    expect(JSON.stringify(ev)).not.toContain("Authorization");
  });

  it("end_turn com texto é a entrega de volta para a sessão", () => {
    const run = novoRun("ag1", {}); run.t0 = ms;
    const ev = doAgente(doAg("assistant", [{ type: "text", text: "Terminei o ajuste\nDetalhe" }], { stop_reason: "end_turn" }), run, ctx);
    expect(ev[0]).toMatchObject({ k: "entregou", de: "ag:ag1", para: "sessao:s1", x: "Terminei o ajuste" });
    expect(run.fim).toBe(true);
  });

  it("ferramenta depois da entrega mostra que ele voltou ao trabalho", () => {
    const run = novoRun("ag1", {}); run.t0 = ms; run.fim = true;
    doAgente(doAg("assistant", [{ type: "tool_use", name: "Grep", input: { pattern: "x" } }]), run, ctx);
    expect(run.fim).toBe(false);
  });

  it("linha sem timestamp é ignorada", () => {
    const run = novoRun("ag1", {});
    expect(doAgente({ type: "assistant", message: { content: [] } }, run, ctx)).toEqual([]);
  });
});

describe("daSessao", () => {
  it("pedido do dono vira aresta dono para sessão", () => {
    const ses = novaSessao();
    const ev = daSessao({ type: "user", timestamp: T, message: { content: "arruma o login" } }, ses, ctx);
    expect(ev[0]).toMatchObject({ k: "pediu", de: "dono", para: "sessao:s1", x: "arruma o login" });
  });

  it("aviso do sistema não é pedido do dono", () => {
    const ses = novaSessao();
    const ev = daSessao({ type: "user", timestamp: T, message: { content: "<system-reminder>oi</system-reminder>" } }, ses, ctx);
    expect(ev).toEqual([]);
  });

  it("resultado de ferramenta não vira pedido", () => {
    const ses = novaSessao();
    const ev = daSessao({ type: "user", timestamp: T, message: { content: [{ type: "tool_result", tool_use_id: "u1", content: "ok" }] } }, ses, ctx);
    expect(ev).toEqual([]);
  });

  it("a própria sessão também edita arquivos", () => {
    const ses = novaSessao();
    const ev = daSessao({ type: "assistant", timestamp: T,
      message: { content: [{ type: "tool_use", name: "Write", input: { file_path: `${ctx.raiz}/x.md` } }] } }, ses, ctx);
    expect(ev[0]).toMatchObject({ k: "editou", de: "sessao:s1", para: "arq:x.md" });
  });

  it("linha de subagente não conta como linha da sessão", () => {
    const ses = novaSessao();
    const ev = daSessao({ type: "user", isSidechain: true, timestamp: T, message: { content: "oi" } }, ses, ctx);
    expect(ev).toEqual([]);
  });
});
