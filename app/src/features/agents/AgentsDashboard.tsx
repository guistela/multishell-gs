import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "../../bridge";
import type { AgentActivity, StatusAgente, SubagenteCompleto } from "../../types";
import GrafoAoVivo from "./GrafoAoVivo";
import "./agents-dashboard.css";

interface Props {
  open: boolean;
  onClose: () => void;
}

const TODOS = "";
const STATUS: StatusAgente[] = ["rodando", "concluido", "falhou"];

/** Depois disso um agente "rodando" provavelmente morreu junto com a sessão.
 *  Ele não some do painel: some do radar, e eu preciso ver isso. */
export const SEM_SINAL_MS = 15 * 60 * 1000;

function minutos(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}min`;
  return `${(ms / 3_600_000).toFixed(1)}h`;
}

/** Valores distintos de um campo, em ordem alfabética. Alimenta os filtros. */
function valores(subs: SubagenteCompleto[], campo: keyof SubagenteCompleto): string[] {
  return [...new Set(subs.map((s) => String(s[campo] ?? "")))].filter(Boolean).sort();
}

export default function AgentsDashboard({ open, onClose }: Props) {
  const { t } = useTranslation("agents");
  const [dados, setDados] = useState<AgentActivity | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [aba, setAba] = useState<"graph" | "list">("graph");
  const [projeto, setProjeto] = useState(TODOS);
  const [espaco, setEspaco] = useState(TODOS);
  const [status, setStatus] = useState<string>(TODOS);

  const carrega = useMemo(() => async () => {
    setCarregando(true);
    setErro(null);
    try {
      const r = await invoke<AgentActivity>("agent_activity", {});
      setDados(r ?? null);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => { if (open && aba === "list") void carrega(); }, [open, aba, carrega]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const todos = dados?.subagentes ?? [];
  const filtrados = todos.filter((s) =>
    (projeto === TODOS || s.projeto === projeto) &&
    (espaco === TODOS || s.espaco === espaco) &&
    (status === TODOS || s.status === status));

  // O resumo segue os filtros: ele responde "quantos em qual projeto" do recorte
  // que eu estou olhando, não do total.
  const porProjeto = useMemo(() => {
    const m = new Map<string, { total: number; rodando: number }>();
    for (const s of filtrados) {
      const f = m.get(s.projeto) ?? { total: 0, rodando: 0 };
      f.total += 1;
      if (s.status === "rodando") f.rodando += 1;
      m.set(s.projeto, f);
    }
    return [...m.entries()].sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]));
  }, [filtrados]);

  if (!open) return null;

  const agora = Date.now();

  return (
    <div className="settings-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="settings-panel agents-panel" role="dialog" aria-modal="true" aria-label={t("title")}>
        <div className="settings-header" role="tablist">
          <h2>{t("title")}</h2>
          <button type="button" role="tab" className="settings-tab" aria-selected={aba === "graph"} onClick={() => setAba("graph")}>
            {t("tabs.graph")}
          </button>
          <button type="button" role="tab" className="settings-tab" aria-selected={aba === "list"} onClick={() => setAba("list")}>
            {t("tabs.list")}
          </button>
          <span className="spacer" />
          {aba === "list" && (
            <button type="button" className="icon" onClick={() => void carrega()} aria-label={t("refresh")}>⟳</button>
          )}
          <button type="button" className="icon" onClick={onClose} aria-label={t("close")}>✕</button>
        </div>

        {aba === "graph" && <GrafoAoVivo ativo={open} />}

        {aba === "list" && <>
        {erro && <div className="settings-error" role="alert">{erro}</div>}

        <div className="agents-filters">
          <label>
            {t("filters.space")}
            <select value={espaco} onChange={(e) => setEspaco(e.target.value)}>
              <option value={TODOS}>{t("filters.all")}</option>
              {valores(todos, "espaco").map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <label>
            {t("filters.project")}
            <select value={projeto} onChange={(e) => setProjeto(e.target.value)}>
              <option value={TODOS}>{t("filters.all")}</option>
              {valores(todos, "projeto").map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <label>
            {t("filters.status")}
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value={TODOS}>{t("filters.all")}</option>
              {STATUS.map((v) => <option key={v} value={v}>{t(`status.${v}`)}</option>)}
            </select>
          </label>
          {carregando && <span className="agents-loading" role="status">{t("loading")}</span>}
        </div>

        <div className="agents-summary" data-testid="resumo-projetos">
          {porProjeto.map(([nome, f]) => (
            <button
              key={nome}
              type="button"
              className={`agents-chip ${projeto === nome ? "is-on" : ""}`}
              data-testid={`fatia-${nome}`}
              onClick={() => setProjeto(projeto === nome ? TODOS : nome)}
            >
              <strong>{nome}</strong>
              <span className="agents-chip-total">{f.total}</span>
              {f.rodando > 0 && <span className="agents-chip-live">{t("running", { n: f.rodando })}</span>}
            </button>
          ))}
        </div>

        <div className="agents-table-wrap">
          <table className="agents-table">
            <thead>
              <tr>
                <th>{t("col.status")}</th>
                <th>{t("col.project")}</th>
                <th>{t("col.type")}</th>
                <th>{t("col.task")}</th>
                <th>{t("col.calls")}</th>
                <th>{t("col.time")}</th>
              </tr>
            </thead>
            <tbody>
              {filtrados.map((s) => {
                const sinal = s.ultimo_sinal ? Date.parse(s.ultimo_sinal) : NaN;
                const parado = s.status === "rodando" && Number.isFinite(sinal) && agora - sinal > SEM_SINAL_MS;
                return (
                  <tr key={`${s.sessao}-${s.id}`}>
                    <td>
                      <span className={`agents-status is-${s.status}`}>{t(`status.${s.status}`)}</span>
                      {parado && (
                        <span className="agents-stale" data-testid={`sem-sinal-${s.id}`} title={s.ultimo_sinal ?? ""}>
                          {t("noSignal", { tempo: minutos(agora - sinal) })}
                        </span>
                      )}
                    </td>
                    <td>
                      {s.projeto}
                      <span className="agents-dim">{s.espaco}</span>
                    </td>
                    <td>{s.tipo}</td>
                    <td className="agents-task">{s.tarefa}</td>
                    <td>{s.chamadas ?? "—"}</td>
                    <td>{s.duracao_ms != null ? minutos(s.duracao_ms) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtrados.length === 0 && !carregando && <p className="agents-empty">{t("empty")}</p>}
        </div>
        </>}
      </div>
    </div>
  );
}
