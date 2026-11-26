import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { varre } from "../agent-scan";

let raiz: string;

/** Monta um espaço de verdade no disco: é o que o varredor vai encontrar. */
function montaEspaco(espaco: string, projetoDir: string, sessao: string) {
  const projects = join(raiz, espaco, "providers", "claude-code", "projects");
  const dir = join(projects, projetoDir);
  mkdirSync(join(dir, sessao, "subagents"), { recursive: true });
  return { projects, dir };
}

const uso = (id: string, tipo: string, tarefa: string, ts: string, cwd: string) => JSON.stringify({
  type: "assistant", timestamp: ts, cwd, gitBranch: "main",
  message: { content: [{ type: "tool_use", id, name: "Agent", input: { subagent_type: tipo, description: tarefa } }] },
});

beforeEach(() => { raiz = mkdtempSync(join(tmpdir(), "ms-scan-")); });
afterEach(() => { rmSync(raiz, { recursive: true, force: true }); });

describe("varre", () => {
  it("acha os subagentes e nomeia o projeto pela raiz do git", async () => {
    const { projects, dir } = montaEspaco("work", "-Users-gs-Projects-peers-deck", "s1");
    // O cwd aponta para dentro do projeto; a raiz é quem tem .git.
    mkdirSync(join(raiz, "repo", "peers-deck", ".git"), { recursive: true });
    const cwd = join(raiz, "repo", "peers-deck", "functions");
    writeFileSync(join(dir, "s1.jsonl"), uso("t1", "Explore", "Mapear rotas", "2026-11-11T16:00:00.000Z", cwd));

    const r = await varre([{ espaco: "work", projectsDir: projects }]);
    expect(r.subagentes).toHaveLength(1);
    expect(r.subagentes[0]).toMatchObject({ espaco: "work", projeto: "peers-deck", sessao: "s1", tipo: "Explore" });
  });

  it("junta o detalhe do transcript do próprio subagente", async () => {
    const { projects, dir } = montaEspaco("work", "-p", "s1");
    writeFileSync(join(dir, "s1.jsonl"), [
      uso("t1", "general-purpose", "Publica", "2026-11-11T16:00:00.000Z", "/x"),
      JSON.stringify({ type: "user", timestamp: "2026-11-11T16:00:01.000Z",
        toolUseResult: { isAsync: true, status: "async_launched", agentId: "ag1" },
        message: { content: [{ type: "tool_result", tool_use_id: "t1" }] } }),
    ].join("\n"));
    writeFileSync(join(dir, "s1", "subagents", "agent-ag1.jsonl"), [
      JSON.stringify({ agentId: "ag1", sessionId: "s1", cwd: "/x", timestamp: "2026-11-11T16:00:05.000Z",
        type: "assistant", message: { content: [{ type: "tool_use", id: "u1", name: "Bash", input: {} }] } }),
      JSON.stringify({ timestamp: "2026-11-11T16:04:00.000Z", type: "assistant",
        message: { content: [{ type: "tool_use", id: "u2", name: "Grep", input: {} }] } }),
    ].join("\n"));

    const r = await varre([{ espaco: "work", projectsDir: projects }]);
    const s = r.subagentes[0];
    expect(s.agente_id).toBe("ag1");
    expect(s.chamadas).toBe(2);
    expect(s.ultimo_sinal).toBe("2026-11-11T16:04:00.000Z");
    expect(s.status).toBe("rodando");
  });

  it("janela de dias corta os transcripts velhos", async () => {
    const { projects, dir } = montaEspaco("work", "-p", "s1");
    const f = join(dir, "s1.jsonl");
    writeFileSync(f, uso("t1", "Explore", "velho", "2020-01-01T00:00:00.000Z", "/x"));
    const antigo = Date.now() / 1000 - 40 * 86400;
    utimesSync(f, antigo, antigo);

    expect((await varre([{ espaco: "work", projectsDir: projects }], { dias: 7 })).subagentes).toHaveLength(0);
    expect((await varre([{ espaco: "work", projectsDir: projects }], { dias: 365 })).subagentes).toHaveLength(1);
  });

  it("segunda varredura reaproveita o cache e não relê nada", async () => {
    const { projects, dir } = montaEspaco("work", "-p", "s1");
    writeFileSync(join(dir, "s1.jsonl"), uso("t1", "Explore", "x", "2026-11-11T16:00:00.000Z", "/x"));
    const cache = new Map();
    const a = await varre([{ espaco: "work", projectsDir: projects }], { cache });
    const b = await varre([{ espaco: "work", projectsDir: projects }], { cache });
    expect(a.lidos).toBe(1);
    expect(b.lidos).toBe(0);
    expect(b.subagentes).toEqual(a.subagentes);
  });

  it("arquivo alterado invalida o cache dele", async () => {
    const { projects, dir } = montaEspaco("work", "-p", "s1");
    const f = join(dir, "s1.jsonl");
    writeFileSync(f, uso("t1", "Explore", "x", "2026-11-11T16:00:00.000Z", "/x"));
    const cache = new Map();
    await varre([{ espaco: "work", projectsDir: projects }], { cache });
    writeFileSync(f, [uso("t1", "Explore", "x", "2026-11-11T16:00:00.000Z", "/x"),
      uso("t2", "fork", "y", "2026-11-11T16:30:00.000Z", "/x")].join("\n"));
    const b = await varre([{ espaco: "work", projectsDir: projects }], { cache });
    expect(b.lidos).toBe(1);
    expect(b.subagentes).toHaveLength(2);
  });

  it("pasta que não existe não quebra a varredura", async () => {
    const r = await varre([{ espaco: "fantasma", projectsDir: join(raiz, "nada") }]);
    expect(r.subagentes).toEqual([]);
    expect(r.arquivos).toBe(0);
  });
});

// O status do agente assincrono vem do transcript dele, nao do pai.
describe("varre e o status do assíncrono", () => {
  function montaAsync(ultimaLinha: string) {
    const { projects, dir } = montaEspaco("work", "-p", "s1");
    writeFileSync(join(dir, "s1.jsonl"), [
      uso("t1", "general-purpose", "Publica", "2026-11-11T16:00:00.000Z", "/x"),
      JSON.stringify({ type: "user", timestamp: "2026-11-11T16:00:01.000Z",
        toolUseResult: { isAsync: true, status: "async_launched", agentId: "ag1" },
        message: { content: [{ type: "tool_result", tool_use_id: "t1" }] } }),
    ].join("\n"));
    writeFileSync(join(dir, "s1", "subagents", "agent-ag1.jsonl"), [
      JSON.stringify({ agentId: "ag1", sessionId: "s1", timestamp: "2026-11-11T16:00:05.000Z", type: "assistant",
        message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "u1", name: "Bash", input: {} }] } }),
      ultimaLinha,
    ].join("\n"));
    return projects;
  }

  it("relatório final do subagente conclui o que o pai deixou aberto", async () => {
    const projects = montaAsync(JSON.stringify({ agentId: "ag1", timestamp: "2026-11-11T16:08:00.000Z",
      type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text: "pronto" }] } }));
    const s = (await varre([{ espaco: "work", projectsDir: projects }])).subagentes[0];
    expect(s.status).toBe("concluido");
    expect(s.fim).toBe("2026-11-11T16:08:00.000Z");
    expect(s.duracao_ms).toBe(8 * 60 * 1000);
  });

  it("sem relatório final continua rodando", async () => {
    const projects = montaAsync(JSON.stringify({ agentId: "ag1", timestamp: "2026-11-11T16:08:00.000Z",
      type: "assistant", message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "u2", name: "Grep", input: {} }] } }));
    const s = (await varre([{ espaco: "work", projectsDir: projects }])).subagentes[0];
    expect(s.status).toBe("rodando");
    expect(s.fim).toBeNull();
  });
});

// A janela nao pode separar o pai do filho: isso deixaria o agente eternamente
// "rodando", porque o relatorio final dele ficaria de fora.
describe("varre e a janela por sessão", () => {
  it("sessão recente traz o subagente velho junto", async () => {
    const { projects, dir } = montaEspaco("work", "-p", "s1");
    const pai = join(dir, "s1.jsonl");
    writeFileSync(pai, [
      uso("t1", "general-purpose", "Publica", "2026-11-11T16:00:00.000Z", "/x"),
      JSON.stringify({ type: "user", timestamp: "2026-11-11T16:00:01.000Z",
        toolUseResult: { isAsync: true, status: "async_launched", agentId: "ag1" },
        message: { content: [{ type: "tool_result", tool_use_id: "t1" }] } }),
    ].join("\n"));
    const filho = join(dir, "s1", "subagents", "agent-ag1.jsonl");
    writeFileSync(filho, JSON.stringify({ agentId: "ag1", timestamp: "2026-11-11T16:08:00.000Z",
      type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] } }));

    // O filho e velho; o pai e de agora.
    const velho = Date.now() / 1000 - 40 * 86400;
    utimesSync(filho, velho, velho);

    const s = (await varre([{ espaco: "work", projectsDir: projects }], { dias: 7 })).subagentes[0];
    expect(s.status).toBe("concluido");
  });

  it("sessão inteira velha fica de fora", async () => {
    const { projects, dir } = montaEspaco("work", "-p", "s1");
    const pai = join(dir, "s1.jsonl");
    writeFileSync(pai, uso("t1", "Explore", "velho", "2020-01-01T00:00:00.000Z", "/x"));
    const velho = Date.now() / 1000 - 40 * 86400;
    utimesSync(pai, velho, velho);
    expect((await varre([{ espaco: "work", projectsDir: projects }], { dias: 7 })).subagentes).toHaveLength(0);
  });
});
