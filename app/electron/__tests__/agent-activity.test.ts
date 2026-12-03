import { describe, expect, it } from "vitest";
import { extraiDetalhe, extraiSubagentes, raizDoProjeto, resumo, type Subagente } from "../agent-activity";

/** Uma linha de transcript do Claude Code, do jeito que ele grava. */
function linhaUso(id: string, tipo: string, tarefa: string, ts: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    type: "assistant", timestamp: ts, cwd: "/Users/gs/Projects/peers-deck", gitBranch: "feat/x", ...extra,
    message: { content: [{ type: "tool_use", id, name: "Agent", input: { subagent_type: tipo, description: tarefa, prompt: "..." } }] },
  });
}

function linhaResultado(id: string, ts: string, erro = false) {
  return JSON.stringify({
    type: "user", timestamp: ts,
    message: { content: [{ type: "tool_result", tool_use_id: id, content: "pronto", ...(erro ? { is_error: true } : {}) }] },
  });
}

const ctx = { espaco: "work", sessao: "sess-1", projeto: "peers-deck" };

describe("extraiSubagentes", () => {
  it("lê tipo, tarefa, início e contexto de uma chamada", () => {
    const subs = extraiSubagentes([linhaUso("t1", "Explore", "Mapear rotas", "2026-11-11T16:19:49.466Z")].join("\n"), ctx);
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({
      id: "t1", tipo: "Explore", tarefa: "Mapear rotas", espaco: "work",
      sessao: "sess-1", projeto: "peers-deck", branch: "feat/x",
      inicio: "2026-11-11T16:19:49.466Z", status: "rodando", fim: null, duracao_ms: null,
    });
  });

  // `tool_use` sem `tool_result` é o unico sinal de que o agente ainda trabalha.
  it("sem resultado o agente continua rodando", () => {
    const subs = extraiSubagentes(linhaUso("t1", "Explore", "x", "2026-11-11T16:00:00.000Z"), ctx);
    expect(subs[0].status).toBe("rodando");
  });

  it("com resultado fecha e calcula a duração", () => {
    const texto = [
      linhaUso("t1", "Explore", "x", "2026-11-11T16:00:00.000Z"),
      linhaResultado("t1", "2026-11-11T16:02:30.000Z"),
    ].join("\n");
    const s = extraiSubagentes(texto, ctx)[0];
    expect(s.status).toBe("concluido");
    expect(s.fim).toBe("2026-11-11T16:02:30.000Z");
    expect(s.duracao_ms).toBe(150_000);
  });

  it("resultado com is_error vira falhou", () => {
    const texto = [
      linhaUso("t1", "fork", "x", "2026-11-11T16:00:00.000Z"),
      linhaResultado("t1", "2026-11-11T16:00:10.000Z", true),
    ].join("\n");
    expect(extraiSubagentes(texto, ctx)[0].status).toBe("falhou");
  });

  it("ignora as outras ferramentas e as linhas quebradas", () => {
    const texto = [
      "{isso nao e json",
      "",
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: "ls" } }] } }),
      linhaUso("t1", "Explore", "x", "2026-11-11T16:00:00.000Z"),
    ].join("\n");
    expect(extraiSubagentes(texto, ctx).map((s) => s.id)).toEqual(["t1"]);
  });

  it("vários subagentes na mesma linha saem todos", () => {
    const linha = JSON.stringify({
      type: "assistant", timestamp: "2026-11-11T16:00:00.000Z",
      message: { content: [
        { type: "tool_use", id: "t1", name: "Agent", input: { subagent_type: "Explore", description: "a" } },
        { type: "tool_use", id: "t2", name: "Agent", input: { subagent_type: "fork", description: "b" } },
      ] },
    });
    expect(extraiSubagentes(linha, ctx).map((s) => s.tipo)).toEqual(["Explore", "fork"]);
  });

  it("subagent_type ausente não derruba a leitura", () => {
    const linha = JSON.stringify({
      type: "assistant", timestamp: "2026-11-11T16:00:00.000Z",
      message: { content: [{ type: "tool_use", id: "t1", name: "Agent", input: { description: "sem tipo" } }] },
    });
    expect(extraiSubagentes(linha, ctx)[0].tipo).toBe("general-purpose");
  });
});

describe("raizDoProjeto", () => {
  const temGit = (p: string) => p === "/Users/gs/Projects/peers-deck";

  it("sobe até a pasta que tem .git", () => {
    expect(raizDoProjeto("/Users/gs/Projects/peers-deck/functions", temGit)).toBe("/Users/gs/Projects/peers-deck");
  });

  // Worktree de agente é o mesmo projeto. Sem isso cada agente viraria um projeto.
  it("worktree de agente volta para o projeto", () => {
    expect(raizDoProjeto("/Users/gs/Projects/peers-deck/.claude/worktrees/agent-a1c9/functions", temGit))
      .toBe("/Users/gs/Projects/peers-deck");
  });

  it("sem .git em lugar nenhum devolve o próprio caminho", () => {
    expect(raizDoProjeto("/tmp/solto", () => false)).toBe("/tmp/solto");
  });

  it("caminho vazio não quebra", () => {
    expect(raizDoProjeto("", () => false)).toBe("");
  });
});

describe("resumo", () => {
  const subs: Subagente[] = [
    { id: "1", agente_id: null, espaco: "work", projeto: "peers-deck", sessao: "s1", tipo: "Explore", tarefa: "a", branch: "main", inicio: "2026-11-11T16:00:00.000Z", fim: null, status: "rodando", duracao_ms: null },
    { id: "2", agente_id: null, espaco: "work", projeto: "peers-deck", sessao: "s1", tipo: "fork", tarefa: "b", branch: "main", inicio: "2026-11-11T16:00:00.000Z", fim: "2026-11-11T16:01:00.000Z", status: "concluido", duracao_ms: 60_000 },
    { id: "3", agente_id: null, espaco: "personal", projeto: "insanos-app", sessao: "s2", tipo: "Explore", tarefa: "c", branch: "main", inicio: "2026-11-11T16:00:00.000Z", fim: null, status: "rodando", duracao_ms: null },
  ];

  it("conta por projeto, com os que estão rodando separados", () => {
    const r = resumo(subs);
    expect(r.porProjeto).toEqual([
      { chave: "peers-deck", total: 2, rodando: 1, concluido: 1, falhou: 0 },
      { chave: "insanos-app", total: 1, rodando: 1, concluido: 0, falhou: 0 },
    ]);
  });

  it("conta por espaço e por tipo de agente", () => {
    const r = resumo(subs);
    expect(r.porEspaco.map((x) => [x.chave, x.total])).toEqual([["work", 2], ["personal", 1]]);
    expect(r.porTipo.map((x) => [x.chave, x.total])).toEqual([["Explore", 2], ["fork", 1]]);
  });

  it("os totais fecham", () => {
    expect(resumo(subs).totais).toEqual({ total: 3, rodando: 2, concluido: 1, falhou: 0 });
  });

  it("lista vazia devolve tudo zerado", () => {
    expect(resumo([]).totais).toEqual({ total: 0, rodando: 0, concluido: 0, falhou: 0 });
    expect(resumo([]).porProjeto).toEqual([]);
  });
});

// Agente assincrono devolve `tool_result` na hora, so dizendo que subiu.
// Tratar isso como fim marcaria como concluido quem acabou de comecar.
describe("agente assíncrono", () => {
  const linhaAsync = (idUso: string, agentId: string, ts: string) => JSON.stringify({
    type: "user", timestamp: ts,
    toolUseResult: { isAsync: true, status: "async_launched", agentId, description: "Publica grafo" },
    message: { content: [{ type: "tool_result", tool_use_id: idUso, content: "subiu" }] },
  });

  it("async_launched não conclui: o agente ainda trabalha", () => {
    const texto = [
      linhaUso("t1", "general-purpose", "Publica grafo", "2026-11-11T16:00:00.000Z"),
      linhaAsync("t1", "af0562ed6126c3a4f", "2026-11-11T16:00:01.000Z"),
    ].join("\n");
    const s = extraiSubagentes(texto, ctx)[0];
    expect(s.status).toBe("rodando");
    expect(s.fim).toBeNull();
  });

  it("guarda o agentId: é ele que liga ao transcript do próprio subagente", () => {
    const texto = [
      linhaUso("t1", "general-purpose", "x", "2026-11-11T16:00:00.000Z"),
      linhaAsync("t1", "af0562ed6126c3a4f", "2026-11-11T16:00:01.000Z"),
    ].join("\n");
    expect(extraiSubagentes(texto, ctx)[0].agente_id).toBe("af0562ed6126c3a4f");
  });

  it("resultado comum segue concluindo", () => {
    const texto = [
      linhaUso("t1", "Explore", "x", "2026-11-11T16:00:00.000Z"),
      linhaResultado("t1", "2026-11-11T16:01:00.000Z"),
    ].join("\n");
    expect(extraiSubagentes(texto, ctx)[0].status).toBe("concluido");
  });
});

// Cada subagente grava o proprio transcript em `<sessao>/subagents/agent-<id>.jsonl`.
// E dali que sai o que ele realmente fez.
describe("extraiDetalhe", () => {
  const linhas = [
    JSON.stringify({ agentId: "ac46", sessionId: "s1", cwd: "/Users/gs/Projects/opin/jira", gitBranch: "HEAD",
      timestamp: "2026-11-11T17:05:16.179Z", type: "assistant",
      message: { content: [{ type: "tool_use", id: "u1", name: "Bash", input: {} }] } }),
    JSON.stringify({ timestamp: "2026-11-11T17:07:00.000Z", type: "assistant",
      message: { content: [{ type: "tool_use", id: "u2", name: "Bash", input: {} }] } }),
    JSON.stringify({ timestamp: "2026-11-11T17:09:48.177Z", type: "assistant",
      message: { content: [{ type: "tool_use", id: "u3", name: "ToolSearch", input: {} }] } }),
  ].join("\n");

  it("tira identidade, tempo e ferramentas usadas", () => {
    const d = extraiDetalhe(linhas);
    expect(d).toMatchObject({
      agente_id: "ac46", sessao: "s1", cwd: "/Users/gs/Projects/opin/jira",
      inicio: "2026-11-11T17:05:16.179Z", ultimo_sinal: "2026-11-11T17:09:48.177Z", chamadas: 3,
    });
    expect(d!.ferramentas).toEqual([{ chave: "Bash", total: 2 }, { chave: "ToolSearch", total: 1 }]);
  });

  it("arquivo vazio não vira detalhe", () => {
    expect(extraiDetalhe("")).toBeNull();
  });

  it("sem agentId não dá para ligar a nada", () => {
    expect(extraiDetalhe(JSON.stringify({ timestamp: "2026-11-11T17:00:00.000Z", type: "assistant" }))).toBeNull();
  });
});

// O fim do agente assincrono so aparece no transcript dele: a ultima linha e
// um `assistant` com `stop_reason: "end_turn"`, que e o relatorio final dele.
describe("extraiDetalhe e o fim do agente", () => {
  const passo = (ts: string) => JSON.stringify({
    agentId: "ag1", sessionId: "s1", timestamp: ts, type: "assistant",
    message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "u1", name: "Bash", input: {} }] },
  });
  const relatorio = (ts: string) => JSON.stringify({
    agentId: "ag1", timestamp: ts, type: "assistant",
    message: { stop_reason: "end_turn", content: [{ type: "text", text: "pronto" }] },
  });

  it("end_turn na última linha é fim", () => {
    const d = extraiDetalhe([passo("2026-11-11T17:00:00.000Z"), relatorio("2026-11-11T17:05:00.000Z")].join("\n"));
    expect(d).toMatchObject({ terminou: true, fim: "2026-11-11T17:05:00.000Z" });
  });

  it("parado no meio de uma ferramenta ainda é trabalho", () => {
    const d = extraiDetalhe([relatorio("2026-11-11T17:00:00.000Z"), passo("2026-11-11T17:05:00.000Z")].join("\n"));
    expect(d).toMatchObject({ terminou: false, fim: null });
  });

  it("só passos, sem relatório, não terminou", () => {
    expect(extraiDetalhe(passo("2026-11-11T17:00:00.000Z"))).toMatchObject({ terminou: false });
  });
});
