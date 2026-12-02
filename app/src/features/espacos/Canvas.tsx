import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  enquadrar, layoutArvore, layoutRadial, passoForca, semente,
  type Corpo, type NoLayout, type Ponto,
} from "./layout";

export type Algoritmo = "arvore" | "forca" | "radial";

export interface Ligacao {
  de: string;
  para: string;
  /** Tipo da interação: é o que o rótulo mostra. */
  k: string;
  peso?: number;
  /** Aresta acesa: ação recente. */
  quente?: boolean;
  cor?: string;
  tracejada?: boolean;
}

export interface ItemDoCanvas {
  id: string;
  pai: string | null;
  largura: number;
  /** Chute inicial. A altura real é medida depois do primeiro quadro. */
  altura: number;
  conteudo: ReactNode;
  classe?: string;
}

interface Props {
  itens: ItemDoCanvas[];
  ligacoes: Ligacao[];
  algoritmo: Algoritmo;
  selecionado?: string | null;
  onSelecionar?: (id: string) => void;
  /** Mudar isto reenquadra: serve para "voltar ao normal" vindo de fora. */
  gatilhoDeEnquadre?: number;
}

/** Abaixo desta temperatura o olho não vê diferença. Parar aqui é o que
 *  mantém a simulação barata: parada, ela não custa nada. */
const ALFA_MINIMO = 0.02;
const ESFRIA = 0.965;

export default function Canvas({
  itens, ligacoes, algoritmo, selecionado, onSelecionar, gatilhoDeEnquadre = 0,
}: Props) {
  const palco = useRef<HTMLDivElement | null>(null);
  const camada = useRef<HTMLDivElement | null>(null);
  const alturas = useRef(new Map<string, number>());
  const posicoes = useRef(new Map<string, Ponto>());
  const corpos = useRef(new Map<string, Corpo>());
  const presos = useRef(new Set<string>());
  const alfa = useRef(0);
  const quadro = useRef<number | null>(null);
  const [vista, setVista] = useState({ zoom: 1, panX: 0, panY: 0 });
  const fixados = useRef(new Map<string, Ponto>());
  const [, repinta] = useState(0);

  /** Nós com a altura que a tela mediu. Altura chutada causa sobreposição. */
  const comAltura = useCallback((): NoLayout[] => itens.map((i) => ({
    id: i.id, pai: i.pai, largura: i.largura, altura: alturas.current.get(i.id) ?? i.altura,
  })), [itens]);

  const recalcula = useCallback((reenquadra: boolean) => {
    const nos = comAltura();
    if (nos.length === 0) { posicoes.current = new Map(); repinta((v) => v + 1); return; }

    if (algoritmo === "forca") {
      corpos.current = semente(nos, posicoes.current);
      for (let i = 0; i < 60; i += 1) passoForca(nos, corpos.current, 1, presos.current);
      posicoes.current = new Map([...corpos.current].map(([id, c]) => [id, { x: c.x, y: c.y }]));
      alfa.current = 0.9;
    } else {
      posicoes.current = algoritmo === "radial" ? layoutRadial(nos) : layoutArvore(nos);
    }
    // Quem você arrastou fica onde largou, qualquer que seja o algoritmo.
    for (const [id, fixo] of fixados.current) {
      if (posicoes.current.has(id)) posicoes.current.set(id, fixo);
    }
    if (reenquadra && palco.current) {
      const r = palco.current.getBoundingClientRect();
      setVista(enquadrar(posicoes.current, nos, r.width, r.height));
    }
    repinta((v) => v + 1);
  }, [algoritmo, comAltura]);

  // Estrutura mudou: recoloca tudo. Não roda a cada evento — só quando nasce
  // ou morre nó, que é o que de fato muda o desenho.
  const assinatura = itens.map((i) => i.id).join("|");
  useEffect(() => { recalcula(true); }, [assinatura, algoritmo, recalcula]);
  useEffect(() => { if (gatilhoDeEnquadre > 0) recalcula(true); }, [gatilhoDeEnquadre, recalcula]);

  // Mede a altura real depois de pintar e reposiciona se mudou.
  useLayoutEffect(() => {
    const el = camada.current;
    if (!el) return;
    let mudou = false;
    for (const filho of Array.from(el.children)) {
      const node = filho as HTMLElement;
      const id = node.dataset.id;
      if (!id) continue;
      const h = node.offsetHeight;
      if (h > 0 && alturas.current.get(id) !== h) { alturas.current.set(id, h); mudou = true; }
    }
    if (mudou && algoritmo !== "forca") recalcula(false);
  });

  const roda = useCallback(() => {
    quadro.current = null;
    if (algoritmo !== "forca") { alfa.current = 0; return; }
    const nos = comAltura();
    passoForca(nos, corpos.current, alfa.current, presos.current);
    posicoes.current = new Map([...corpos.current].map(([id, c]) => [id, { x: c.x, y: c.y }]));
    for (const [id, p] of fixados.current) if (posicoes.current.has(id)) posicoes.current.set(id, p);
    repinta((v) => v + 1);
    alfa.current *= ESFRIA;
    if (alfa.current > ALFA_MINIMO) quadro.current = requestAnimationFrame(roda);
    else alfa.current = 0;
  }, [algoritmo, comAltura]);

  const reaquece = useCallback((a = 0.7) => {
    if (algoritmo !== "forca") return;
    alfa.current = Math.max(alfa.current, a);
    if (quadro.current === null) quadro.current = requestAnimationFrame(roda);
  }, [algoritmo, roda]);

  useEffect(() => {
    if (algoritmo === "forca") reaquece(0.9);
    return () => { if (quadro.current !== null) cancelAnimationFrame(quadro.current); quadro.current = null; };
  }, [algoritmo, reaquece]);

  // Arrastar o fundo move a vista; o transform é barato e não repinta nada.
  const puxaFundo = (e: React.MouseEvent) => {
    const x0 = e.clientX - vista.panX, y0 = e.clientY - vista.panY;
    const mv = (ev: MouseEvent) => setVista((v) => ({ ...v, panX: ev.clientX - x0, panY: ev.clientY - y0 }));
    const up = () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
  };

  const puxaCard = (e: React.MouseEvent, id: string) => {
    if ((e.target as HTMLElement).closest("button,input,textarea,[contenteditable='true']")) return;
    e.stopPropagation();
    const inicial = posicoes.current.get(id);
    if (!inicial) return;
    const x0 = e.clientX, y0 = e.clientY, px = inicial.x, py = inicial.y;
    let moveu = false;
    const mv = (ev: MouseEvent) => {
      const dx = (ev.clientX - x0) / vista.zoom, dy = (ev.clientY - y0) / vista.zoom;
      if (Math.abs(dx) + Math.abs(dy) > 3) moveu = true;
      if (!moveu) return;
      const novo = { x: px + dx, y: py + dy };
      posicoes.current.set(id, novo);
      fixados.current.set(id, novo);
      presos.current.add(id);
      const c = corpos.current.get(id);
      if (c) { c.x = novo.x; c.y = novo.y; c.vx = 0; c.vy = 0; }
      // Em força os vizinhos se reacomodam atrás, como no Neo4j.
      if (algoritmo === "forca") reaquece(0.45);
      repinta((v) => v + 1);
    };
    const up = () => {
      window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up);
      if (!moveu) onSelecionar?.(id);
    };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
  };

  const soltaFixo = (id: string) => {
    fixados.current.delete(id);
    presos.current.delete(id);
    recalcula(false);
    reaquece(0.5);
  };

  const zoomNaRoda = (e: React.WheelEvent) => {
    const f = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    setVista((v) => {
      const novo = Math.min(2, Math.max(0.2, v.zoom * f));
      const r = palco.current?.getBoundingClientRect();
      if (!r) return { ...v, zoom: novo };
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      return { zoom: novo, panX: mx - (mx - v.panX) * (novo / v.zoom), panY: my - (my - v.panY) * (novo / v.zoom) };
    });
  };

  const alturaDe = (id: string) => alturas.current.get(id) ?? itens.find((i) => i.id === id)?.altura ?? 100;
  const larguraDe = (id: string) => itens.find((i) => i.id === id)?.largura ?? 210;

  return (
    <div className="esp-palco" ref={palco} onMouseDown={puxaFundo} onWheel={zoomNaRoda}>
      <div className="esp-zoom">
        <button type="button" onClick={() => setVista((v) => ({ ...v, zoom: Math.min(2, v.zoom * 1.2) }))}>+</button>
        <button type="button" onClick={() => setVista((v) => ({ ...v, zoom: Math.max(0.2, v.zoom / 1.2) }))}>−</button>
        <button type="button" onClick={() => recalcula(true)} title="Enquadrar">⤢</button>
      </div>

      <svg className="esp-fios">
        <g transform={`translate(${vista.panX}, ${vista.panY}) scale(${vista.zoom})`}>
          {ligacoes.map((l) => {
            const P = posicoes.current.get(l.de), C = posicoes.current.get(l.para);
            if (!P || !C) return null;
            const lp = larguraDe(l.de), lc = larguraDe(l.para);
            let d: string, mx: number, my: number;
            if (algoritmo === "arvore") {
              const x1 = P.x + lp / 2, y1 = P.y + alturaDe(l.de), x2 = C.x + lc / 2, y2 = C.y;
              const m = (y1 + y2) / 2;
              d = `M ${x1} ${y1} L ${x1} ${m} L ${x2} ${m} L ${x2} ${y2}`;
              mx = (x1 + x2) / 2; my = m;
            } else {
              const x1 = P.x + lp / 2, y1 = P.y + alturaDe(l.de) / 2;
              const x2 = C.x + lc / 2, y2 = C.y + alturaDe(l.para) / 2;
              d = `M ${x1} ${y1} L ${x2} ${y2}`;
              mx = (x1 + x2) / 2; my = (y1 + y2) / 2;
            }
            return (
              <g key={`${l.de}>${l.para}:${l.k}`}>
                <path d={d} fill="none" stroke={l.cor ?? "var(--esp-borda)"}
                  strokeWidth={l.quente ? 2 : 1.4} opacity={l.quente ? 0.95 : 0.45}
                  strokeDasharray={l.tracejada ? "4 3" : undefined} />
                <text className={`esp-rotulo ${l.quente ? "quente" : ""}`} x={mx} y={my - 4} textAnchor="middle">
                  {l.k}{l.peso && l.peso > 1 ? ` ×${l.peso}` : ""}
                </text>
              </g>
            );
          })}
        </g>
      </svg>

      <div className="esp-camada" ref={camada}
        style={{ transform: `translate(${vista.panX}px, ${vista.panY}px) scale(${vista.zoom})` }}>
        {itens.map((i) => {
          const p = posicoes.current.get(i.id) ?? { x: 0, y: 0 };
          return (
            <div
              key={i.id}
              data-id={i.id}
              className={`esp-no ${i.classe ?? ""} ${selecionado === i.id ? "sel" : ""} ${fixados.current.has(i.id) ? "fixo" : ""}`}
              style={{ left: p.x, top: p.y, width: i.largura }}
              onMouseDown={(e) => puxaCard(e, i.id)}
              onDoubleClick={(e) => { e.stopPropagation(); soltaFixo(i.id); }}
            >
              {i.conteudo}
            </div>
          );
        })}
      </div>
    </div>
  );
}
