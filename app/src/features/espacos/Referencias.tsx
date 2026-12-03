import { useTranslation } from "react-i18next";
import type { EntidadeNo, RefEntidade } from "../../types";

interface Props {
  entidade: EntidadeNo | null;
  porId: Map<string, EntidadeNo>;
  onIr: (id: string) => void;
}

/** O tipo que a página mostra ao lado de cada bloco. É o contrato, não enfeite. */
const TIPO_DO_BLOCO: Record<string, string> = {
  projetos: "Ref<projeto>[]",
  shells: "Ref<shell>[]",
  agentes: "Ref<agente>[]",
  subsessoes: "Ref<subsessao>[]",
  arquivos: "Ref<arquivo>[]",
  espacos: "Ref<espaco>[]",
  citadoPor: "readonly Ref<Entidade>[]",
};

function Bloco({ chave, refs, porId, onIr, nota }: {
  chave: string; refs: RefEntidade[]; porId: Map<string, EntidadeNo>;
  onIr: (id: string) => void; nota?: string;
}) {
  const { t } = useTranslation("espacos");
  if (refs.length === 0) return null;
  return (
    <section className="esp-bloco">
      <header>
        <b>{t(`refs.bloco.${chave}`)}</b>
        <span className="tipo">{TIPO_DO_BLOCO[chave] ?? "Ref[]"}</span>
        {nota && <span className="nota">{nota}</span>}
      </header>
      <ul>
        {refs.slice(0, 60).map((r) => {
          const alvo = porId.get(r.id);
          return (
            <li key={r.id}>
              <span className="pin">{r.tipo === "espaco" ? "◫" : r.tipo === "shell" ? "▦"
                : r.tipo === "agente" ? "◆" : r.tipo === "subsessao" ? "⛬" : r.tipo === "projeto" ? "📁" : "·"}</span>
              <button type="button" className="ref" onClick={() => onIr(r.id)}>
                {alvo?.nome ?? r.id}
              </button>
              <span className="mono">{r.tipo}</span>
            </li>
          );
        })}
      </ul>
      {refs.length > 60 && <p className="esp-nota">+{refs.length - 60}</p>}
    </section>
  );
}

export default function Referencias({ entidade, porId, onIr }: Props) {
  const { t } = useTranslation("espacos");
  if (!entidade) return <p className="esp-vazio">{t("refs.escolha")}</p>;

  const e = entidade;
  const saidas: Array<[string, RefEntidade[]]> = [];
  if (e.tipo === "espaco") { saidas.push(["projetos", e.projetos], ["shells", e.shells]); }
  if (e.tipo === "projeto") saidas.push(["espacos", e.espacos]);
  if (e.tipo === "shell") saidas.push(["agentes", e.agentes], ["subsessoes", e.subsessoes]);
  if (e.tipo === "subsessao") saidas.push(["agentes", e.agentes]);
  if (e.tipo === "agente") saidas.push(["arquivos", e.arquivos]);
  if (e.tipo === "arquivo") saidas.push(["agentes", e.agentes], ["shells", e.shells]);

  const viveu = e.nasceu
    ? `${new Date(e.nasceu).toLocaleString()}${e.morreu ? ` → ${new Date(e.morreu).toLocaleString()}` : ` → ${t("refs.agora")}`}`
    : null;

  return (
    <div className="esp-doc">
      <div className="trilha">{t(`no.${e.tipo}`)}</div>
      <h2>{e.nome}</h2>
      <p className="sub">
        {e.tipo === "agente" && <>{(e as { papel: string }).papel} · {(e as { status: string }).status} · </>}
        {viveu ?? t("refs.semTempo")}
      </p>

      {saidas.map(([chave, refs]) => (
        <Bloco key={chave} chave={chave} refs={refs} porId={porId} onIr={onIr} />
      ))}

      <Bloco chave="citadoPor" refs={e.citadoPor} porId={porId} onIr={onIr} nota={t("refs.derivado")} />

      <section className="esp-bloco">
        <header><b>{t("refs.contrato")}</b><span className="tipo">typesafe</span></header>
        <pre>{`type Ref<T extends TipoEntidade> = { tipo: T; id: string }

interface ${e.tipo[0].toUpperCase() + e.tipo.slice(1)} {
  tipo: "${e.tipo}"; id: string; nome: string;
  nasceu: number | null; morreu: number | null;
${saidas.map(([c]) => `  ${c}: ${TIPO_DO_BLOCO[c]};`).join("\n")}
  citadoPor: readonly Ref<Entidade>[];  // derivado, nunca escrito à mão
}`}</pre>
      </section>
    </div>
  );
}
