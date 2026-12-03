import { useTranslation } from "react-i18next";
import type { CustosDoTime, EntidadeNo } from "../../types";

interface Props {
  custos: CustosDoTime | null;
  /** Para dar nome ao agente em vez de mostrar o id cru. */
  porId: Map<string, EntidadeNo>;
}

const mil = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : String(n);
const dinheiro = (n: number) => `US$ ${n.toFixed(2)}`;

export default function Custos({ custos, porId }: Props) {
  const { t } = useTranslation("espacos");
  const total = custos?.total;
  if (!total || total.tokens === 0) return <p className="esp-vazio">{t("custos.vazio")}</p>;

  const linhas = Object.entries(custos.porAgente)
    .map(([id, c]) => ({ id, nome: porId.get(`agente:${id}`)?.nome ?? id, ...c }))
    .filter((l) => l.tokens > 0)
    .sort((a, b) => b.custo - a.custo)
    .slice(0, 40);
  const maior = Math.max(...linhas.map((l) => l.custo), 0.000001);

  return (
    <div className="esp-custos">
      <div className="esp-kpis">
        <div className="kpi"><div className="n">{dinheiro(total.custo)}</div><div className="r">{t("custos.total")}</div></div>
        <div className="kpi"><div className="n">{mil(total.tokens)}</div><div className="r">{t("custos.tokens")}</div></div>
        <div className="kpi"><div className="n">{mil(total.cache_leitura)}</div><div className="r">{t("custos.cache")}</div></div>
        <div className="kpi"><div className="n verde">{dinheiro(total.economia_cache)}</div><div className="r">{t("custos.economia")}</div></div>
      </div>

      <table className="esp-tabela">
        <thead>
          <tr>
            <th>{t("custos.agente")}</th>
            <th className="num">{t("custos.entrada")}</th>
            <th className="num">{t("custos.saida")}</th>
            <th className="num">{t("custos.cache")}</th>
            <th className="num">{t("custos.custo")}</th>
            <th className="peso">{t("custos.peso")}</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.id}>
              <td>{l.nome}</td>
              <td className="num">{mil(l.entrada)}</td>
              <td className="num">{mil(l.saida)}</td>
              <td className="num verde">{mil(l.cache_leitura)}</td>
              <td className="num">{dinheiro(l.custo)}</td>
              <td><div className="barra"><i style={{ width: `${(l.custo / maior) * 100}%` }} /></div></td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="esp-nota">{t("custos.fonte")}</p>
      {Object.keys(total.por_modelo).length > 1 && (
        <p className="esp-nota">
          {Object.entries(total.por_modelo).map(([m, v]) => `${m}: ${dinheiro(v.custo)}`).join(" · ")}
        </p>
      )}
    </div>
  );
}
