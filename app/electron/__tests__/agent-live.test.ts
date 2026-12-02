import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readdirSync } from "node:fs";
import { AoVivo } from "../agent-live";

const realLista = (p: string) => { try { return readdirSync(p); } catch { return []; } };

let raiz: string;
let projects: string;
let dir: string;

const T1 = "2026-11-26T17:00:00.000Z";
const T2 = "2026-11-26T17:00:30.000Z";

const pedido = (txt: string, ts: string) =>
  JSON.stringify({ type: "user", timestamp: ts, cwd: "/proj", message: { content: txt } }) + "\n";

const edicao = (arq: string, ts: string) =>
  JSON.stringify({ type: "assistant", timestamp: ts, cwd: "/proj",
    message: { content: [{ type: "tool_use", name: "Write", input: { file_path: `/proj/${arq}` } }] } }) + "\n";

beforeEach(() => {
  raiz = mkdtempSync(join(tmpdir(), "ms-vivo-"));
  projects = join(raiz, "work", "providers", "claude-code", "projects");
  dir = join(projects, "-proj");
  mkdirSync(join(dir, "s1", "subagents"), { recursive: true });
});
afterEach(() => { rmSync(raiz, { recursive: true, force: true }); });

const vivo = () => new AoVivo({ raizes: () => [{ espaco: "work", projectsDir: projects }] });

describe("AoVivo", () => {
  it("acha a sessão e tira os eventos dela", () => {
    writeFileSync(join(dir, "s1.jsonl"), pedido("arruma o login", T1));
    const v = vivo();
    v.tick();
    expect(v.eventos().map((e) => [e.k, e.x])).toEqual([["pediu", "arruma o login"]]);
  });

  // O arquivo cresce o tempo todo. Reler do zero a cada volta queimaria o CPU.
  it("segunda volta lê só o que foi acrescentado", () => {
    const f = join(dir, "s1.jsonl");
    writeFileSync(f, pedido("primeiro", T1));
    const v = vivo();
    v.tick();
    expect(v.eventos()).toHaveLength(1);

    appendFileSync(f, edicao("a.ts", T2));
    const lidos = v.tick();
    expect(lidos.novos).toBe(1);
    expect(v.eventos().map((e) => e.k)).toEqual(["pediu", "editou"]);
  });

  it("nada mudou, nada é lido", () => {
    writeFileSync(join(dir, "s1.jsonl"), pedido("x", T1));
    const v = vivo();
    v.tick();
    expect(v.tick().novos).toBe(0);
  });

  it("linha pela metade espera o resto chegar", () => {
    const f = join(dir, "s1.jsonl");
    const inteira = pedido("pedido inteiro", T1);
    writeFileSync(f, inteira.slice(0, 30));
    const v = vivo();
    v.tick();
    expect(v.eventos()).toHaveLength(0);

    appendFileSync(f, inteira.slice(30));
    v.tick();
    expect(v.eventos().map((e) => e.x)).toEqual(["pedido inteiro"]);
  });

  it("subagente novo entra sozinho, com o tipo vindo do meta", () => {
    writeFileSync(join(dir, "s1.jsonl"), pedido("faça", T1));
    const v = vivo();
    v.tick();

    const sub = join(dir, "s1", "subagents", "agent-ag1.jsonl");
    writeFileSync(join(dir, "s1", "subagents", "agent-ag1.meta.json"),
      JSON.stringify({ agentType: "dev-senior", description: "Arruma o modal" }));
    writeFileSync(sub, JSON.stringify({ type: "user", timestamp: T2, message: { content: "vai" } }) + "\n");

    v.tick();
    const d = v.eventos().find((e) => e.k === "delegou");
    expect(d).toMatchObject({ de: "sessao:s1", para: "ag:ag1", x: "Arruma o modal" });
  });

  it("os eventos saem em ordem de tempo", () => {
    writeFileSync(join(dir, "s1.jsonl"), edicao("b.ts", T2) + pedido("antes", T1));
    const v = vivo();
    v.tick();
    expect(v.eventos().map((e) => e.t)).toEqual([Date.parse(T1), Date.parse(T2)]);
  });

  it("arquivo truncado volta a ser lido do começo", () => {
    const f = join(dir, "s1.jsonl");
    writeFileSync(f, pedido("velho", T1));
    const v = vivo();
    v.tick();
    writeFileSync(f, pedido("novo", T2));
    v.tick();
    expect(v.eventos().map((e) => e.x)).toContain("novo");
  });

  it("guarda no máximo o teto de eventos, jogando fora os mais velhos", () => {
    const linhas = [];
    for (let i = 0; i < 30; i += 1) linhas.push(edicao(`f${i}.ts`, new Date(Date.parse(T1) + i * 1000).toISOString()));
    writeFileSync(join(dir, "s1.jsonl"), linhas.join(""));
    const v = new AoVivo({ raizes: () => [{ espaco: "work", projectsDir: projects }], teto: 10 });
    v.tick();
    expect(v.eventos()).toHaveLength(10);
    expect(v.eventos()[0].x).toBe("f20.ts");
  });

  it("pasta inexistente não quebra", () => {
    const v = new AoVivo({ raizes: () => [{ espaco: "x", projectsDir: join(raiz, "nada") }] });
    expect(() => v.tick()).not.toThrow();
    expect(v.eventos()).toEqual([]);
  });
});

// "Ao vivo" e trabalho de agora. Seguir 900 transcripts velhos fazia cada volta
// custar 18 segundos, e o painel nunca acompanharia.
describe("AoVivo e a janela de tempo", () => {
  it("transcript velho fica de fora", () => {
    const f = join(dir, "s1.jsonl");
    writeFileSync(f, pedido("coisa velha", T1));
    const velho = Date.now() / 1000 - 48 * 3600;
    utimesSync(f, velho, velho);

    const v = new AoVivo({ raizes: () => [{ espaco: "work", projectsDir: projects }], janelaMs: 6 * 3600_000 });
    v.tick();
    expect(v.eventos()).toEqual([]);
    expect(v.tick().fontes).toBe(0);
  });

  it("transcript velho que volta a crescer entra na hora", () => {
    const f = join(dir, "s1.jsonl");
    writeFileSync(f, pedido("velho", T1));
    const velho = Date.now() / 1000 - 48 * 3600;
    utimesSync(f, velho, velho);

    const v = new AoVivo({ raizes: () => [{ espaco: "work", projectsDir: projects }], janelaMs: 6 * 3600_000 });
    v.tick();
    appendFileSync(f, pedido("acordou", T2));
    v.tick();
    expect(v.eventos().map((e) => e.x)).toContain("acordou");
  });

  // Arquivo de 60 MB nao pode ser lido inteiro so para mostrar o que houve agora.
  it("arquivo grande entra pelo fim, não pelo começo", () => {
    const f = join(dir, "s1.jsonl");
    const enche = [];
    for (let i = 0; i < 400; i += 1) enche.push(edicao(`velho${i}.ts`, T1));
    writeFileSync(f, enche.join("") + pedido("o que importa", T2));

    const v = new AoVivo({ raizes: () => [{ espaco: "work", projectsDir: projects }], maxHistoricoBytes: 2000 });
    v.tick();
    const textos = v.eventos().map((e) => e.x);
    expect(textos).toContain("o que importa");
    expect(textos).not.toContain("velho0.ts");
  });

  it("linha cortada pelo recuo é descartada inteira", () => {
    const f = join(dir, "s1.jsonl");
    const enche = [];
    for (let i = 0; i < 400; i += 1) enche.push(edicao(`velho${i}.ts`, T1));
    writeFileSync(f, enche.join(""));
    const v = new AoVivo({ raizes: () => [{ espaco: "work", projectsDir: projects }], maxHistoricoBytes: 500 });
    expect(() => v.tick()).not.toThrow();
    // Nada de evento com texto quebrado no meio.
    for (const e of v.eventos()) expect(e.x).toMatch(/^velho\d+\.ts$/);
  });
});

// Sem isso a descoberta fazia stat em 914 arquivos a cada volta: 3,6s por volta.
describe("AoVivo e o custo da descoberta", () => {
  it("pasta que não mudou não é listada de novo", () => {
    writeFileSync(join(dir, "s1.jsonl"), pedido("x", T1));
    let listagens = 0;
    const v = new AoVivo({
      raizes: () => [{ espaco: "work", projectsDir: projects }],
      lista: (p) => { listagens += 1; return realLista(p); },
    });
    v.tick();
    const depoisDaPrimeira = listagens;
    expect(depoisDaPrimeira).toBeGreaterThan(0);
    v.tick();
    v.tick();
    expect(listagens).toBe(depoisDaPrimeira);
  });

  it("arquivo novo na pasta faz ela ser listada outra vez", () => {
    writeFileSync(join(dir, "s1.jsonl"), pedido("x", T1));
    const v = new AoVivo({ raizes: () => [{ espaco: "work", projectsDir: projects }] });
    v.tick();
    writeFileSync(join(dir, "s2.jsonl"), pedido("sessão nova", T2));
    v.tick();
    expect(v.eventos().map((e) => e.x)).toContain("sessão nova");
  });
});

// O leitor já passa por toda linha. Contar tokens no mesmo passo é de graça;
// uma segunda leitura dos mesmos GB não seria.
describe("AoVivo e o custo", () => {
  const comUso = (ts: string, ent: number, sai: number, cache = 0) => JSON.stringify({
    type: "assistant", timestamp: ts, cwd: "/proj",
    message: { model: "claude-opus-5-5",
      usage: { input_tokens: ent, output_tokens: sai, cache_read_input_tokens: cache },
      content: [{ type: "text", text: "ok" }] },
  }) + "\n";

  it("soma os tokens da sessão", () => {
    writeFileSync(join(dir, "s1.jsonl"), pedido("faça", T1) + comUso(T2, 100, 200));
    const v = vivo();
    v.tick();
    const c = v.custos();
    expect(c.total.entrada).toBe(100);
    expect(c.total.saida).toBe(200);
    expect(c.total.custo).toBeGreaterThan(0);
  });

  it("separa o custo por agente", () => {
    writeFileSync(join(dir, "s1.jsonl"), pedido("faça", T1));
    writeFileSync(join(dir, "s1", "subagents", "agent-ag1.meta.json"),
      JSON.stringify({ agentType: "dev-senior", description: "Arruma" }));
    writeFileSync(join(dir, "s1", "subagents", "agent-ag1.jsonl"), comUso(T2, 50, 60, 9000));
    const v = vivo();
    v.tick();
    const c = v.custos();
    expect(c.porAgente["ag1"].entrada).toBe(50);
    expect(c.porAgente["ag1"].cache_leitura).toBe(9000);
    expect(c.porAgente["ag1"].economia_cache).toBeGreaterThan(0);
  });

  it("linha já lida não é contada duas vezes", () => {
    const f = join(dir, "s1.jsonl");
    writeFileSync(f, comUso(T1, 10, 10));
    const v = vivo();
    v.tick();
    v.tick();
    expect(v.custos().total.entrada).toBe(10);
  });

  it("sem uso nenhum o total é zero", () => {
    writeFileSync(join(dir, "s1.jsonl"), pedido("x", T1));
    const v = vivo();
    v.tick();
    expect(v.custos().total.custo).toBe(0);
  });
});
