import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import catalogJson from "./data/blogs.json";
import type { Blog, Catalog } from "../shared/blogs";
import { buildCity } from "./lib/layout";
import type { CityBuilding } from "./lib/types";
import CityScene from "./scene/CityScene";
import { commandFor, IDLE_SELECTION, markDrift, planSelection, type CameraCommandSpec, type SelectionState } from "./lib/selection";
import Hud from "./ui/Hud";
import BlogPanel from "./ui/BlogPanel";
import Directory from "./ui/Directory";

const catalog = catalogJson as unknown as Catalog;

export default function App() {
  const city = useMemo(() => buildCity(catalog.blogs), []);
  const byId = useMemo(() => new Map(city.buildings.map((b) => [b.blog.id, b])), [city]);

  // selectedId and command move together: the command's token is what the
  // camera chain uses to cancel any older flight.
  const [selection, setSelection] = useState<SelectionState>(IDLE_SELECTION);
  const [command, setCommand] = useState<CameraCommandSpec | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [dirOpen, setDirOpen] = useState(false);
  const [pointer, setPointer] = useState({ x: 0, y: 0 });

  // Mirror of `selection` that is updated synchronously, so two clicks in the
  // same tick each see the previous one (and produce distinct tokens).
  const selectionRef = useRef<SelectionState>(IDLE_SELECTION);

  const selected = selection.id ? (byId.get(selection.id) ?? null) : null;
  const hovered = hoveredId ? (byId.get(hoveredId) ?? null) : null;

  // Update the selection and, in the same render, the camera command.
  const runSelection = useCallback((id: string | null) => {
    const prev = selectionRef.current;
    const next = planSelection(prev, id, prev.token + 1);
    if (!next) return; // the same tower clicked again: no new flight
    selectionRef.current = next;
    setSelection(next);
    setCommand(commandFor(next));
  }, []);

  const select = useCallback(
    (b: CityBuilding | null) => {
      runSelection(b ? b.blog.id : null);
    },
    [runSelection],
  );

  const random = useCallback(() => {
    const pool = city.buildings;
    if (!pool.length) return;
    // picking the tower already selected would be swallowed by the
    // "same tower twice" rule, so choose from the other towers
    const current = selectionRef.current.id;
    const choices = current ? pool.filter((b) => b.blog.id !== current) : pool;
    const pick = choices[Math.floor(Math.random() * choices.length)];
    if (pick) select(pick);
  }, [city.buildings, select]);

  const pickBlog = useCallback(
    (blog: Blog) => {
      const b = byId.get(blog.id);
      if (b) select(b);
      setDirOpen(false);
    },
    [byId, select],
  );

  // the visitor grabbed the camera during the flight to the selected tower:
  // the card stays, but a later click on the same tower may fly back
  const onTakeover = useCallback(() => {
    const prev = selectionRef.current;
    const next = markDrift(prev);
    if (next === prev) return;
    selectionRef.current = next;
    setSelection(next);
  }, []);

  // tooltip follows the pointer
  useEffect(() => {
    if (!hovered) return;
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setPointer({ x: e.clientX, y: e.clientY });
      });
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [hovered]);

  // Esc: close overlays and end the whole chain — flight freezes where it is,
  // card, beam, hover wireframe and pointer cursor are all cleared.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDirOpen(false);
        // dropping the hover state as well releases the pointer cursor; it
        // comes back on the next real pointer move over a tower
        setHoveredId(null);
        runSelection(null);
      }
      if (e.key === "r" && !e.metaKey && !e.ctrlKey && document.activeElement?.tagName !== "INPUT") random();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [random, runSelection]);

  return (
    <div className="app">
      <div className="scene">
        <CityScene
          layout={city}
          selected={selected}
          hovered={hovered}
          command={command}
          onHover={(b) => setHoveredId(b ? b.blog.id : null)}
          onSelect={select}
          onTakeover={onTakeover}
        />
      </div>

      <div className="ui">
        <Hud
          stats={catalog.stats}
          onDirectory={() => setDirOpen(true)}
          onRandom={random}
        />

        <BlogPanel building={selected} onClose={() => select(null)} onRandom={random} />

        <footer className="credit">
          源码：<a href="https://github.com/mukunjin/blog-city" target="_blank" rel="noreferrer noopener">mukunjin/blog-city</a>
          {" · "}
          数据：<a href="https://github.com/timqian/chinese-independent-blogs" target="_blank" rel="noreferrer noopener">中文独立博客列表</a>
          {" · "}
          {catalog.stats.total.toLocaleString("en-US")} 个博客
        </footer>
      </div>

      {hovered && !selected && (
        <div
          className="tooltip"
          style={{
            left: Math.min(pointer.x + 16, window.innerWidth - 250),
            top: Math.min(pointer.y + 18, window.innerHeight - 80),
          }}
        >
          <b>{hovered.blog.name}</b>
          <span>{hovered.blog.tags.slice(0, 3).join(" · ") || "无标签"}</span>
          <em>{hovered.blog.dead ? "疑似失效 · 楼还立着" : `活跃度 ${Math.round(hovered.blog.fresh * 100)}%`}</em>
        </div>
      )}

      <Directory open={dirOpen} blogs={catalog.blogs} onClose={() => setDirOpen(false)} onPick={pickBlog} />

    </div>
  );
}
