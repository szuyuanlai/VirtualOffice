"use client";

import { useEffect, useState } from "react";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { WallStickyNote } from "@/types/database";

const STICKY_PAPER_FILL: Record<
  string,
  { bg: string; badge: string; pin: string }
> = {
  yellow: { bg: "#fef08a", badge: "#a16207", pin: "#ef4444" },
  pink: { bg: "#fbcfe8", badge: "#be185d", pin: "#f59e0b" },
  blue: { bg: "#bae6fd", badge: "#0369a1", pin: "#ec4899" },
  green: { bg: "#bbf7d0", badge: "#15803d", pin: "#2563eb" },
};

/**
 * Dynamic Cork/Magnetic Anonymous Sticky Notes Board CanvasTexture for the East Wall.
 * Draws up to 12 colorful slightly-tilted sticky notes with pushpins & Traditional Chinese text.
 */
function buildStickyNotesBoardTexture(
  notes: WallStickyNote[]
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 800;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    // 1. Warm tactile corkboard background
    const corkGrad = ctx.createLinearGradient(0, 0, 1280, 800);
    corkGrad.addColorStop(0, "#d6ad7c");
    corkGrad.addColorStop(0.5, "#cca06d");
    corkGrad.addColorStop(1, "#c2935e");
    ctx.fillStyle = corkGrad;
    ctx.fillRect(0, 0, 1280, 800);

    // Subtle deterministic cork grain dots
    for (let i = 0; i < 420; i += 1) {
      const gx = (i * 97 + 19) % 1280;
      const gy = (i * 61 + 103) % 800;
      ctx.fillStyle =
        i % 2 === 0
          ? "rgba(120, 72, 28, 0.16)"
          : "rgba(255, 241, 218, 0.14)";
      ctx.fillRect(gx, gy, (i % 4) + 2, (i % 3) + 2);
    }

    // 2. Top Board Header Strip
    ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
    ctx.fillRect(0, 0, 1280, 96);
    ctx.fillStyle = "#f59e0b";
    ctx.fillRect(0, 92, 1280, 4);

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#ffffff";
    ctx.font =
      'bold 38px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText("公司匿名建議與靈感牆", 42, 48);

    ctx.textAlign = "right";
    ctx.fillStyle = "#fcd34d";
    ctx.font =
      'bold 24px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText(
      `共 ${notes.length} 則匿名便利貼 · 點擊牆板張貼與瀏覽`,
      1238,
      48
    );

    // 3. Draw colorful tilted sticky notes in a 4 x 3 organic grid
    const visible = notes.slice(0, 12);
    if (visible.length === 0) {
      ctx.save();
      ctx.translate(640, 440);
      ctx.rotate(-0.03);
      ctx.shadowColor = "rgba(15, 23, 42, 0.28)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = "#fef08a";
      ctx.fillRect(-260, -140, 520, 280);
      ctx.restore();

      // Red pushpin
      ctx.beginPath();
      ctx.arc(640, 316, 12, 0, Math.PI * 2);
      ctx.fillStyle = "#ef4444";
      ctx.fill();

      ctx.textAlign = "center";
      ctx.fillStyle = "#78350f";
      ctx.font =
        'bold 32px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
      ctx.fillText("歡迎匿名留下建議與靈感！", 640, 412);
      ctx.fillStyle = "#475569";
      ctx.font =
        '24px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
      ctx.fillText("點擊此木框公告板，貼上第一張便利貼", 640, 472);
    } else {
      const cols = 4;
      const cellW = 286;
      const cellH = 212;
      const startX = 64;
      const startY = 128;

      visible.forEach((note, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        let hash = 0;
        for (let i = 0; i < note.id.length; i += 1) {
          hash = (hash * 31 + note.id.charCodeAt(i)) % 997;
        }
        const jitterX = ((hash % 15) - 7) * 1.4;
        const jitterY = (((hash >> 3) % 13) - 6) * 1.4;
        const angle = (((hash >> 5) % 9) - 4) * 0.015;

        const cx = startX + col * (cellW + 14) + cellW / 2 + jitterX;
        const cy = startY + row * (cellH + 14) + cellH / 2 + jitterY;
        const palette =
          STICKY_PAPER_FILL[note.color] ?? STICKY_PAPER_FILL.yellow;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);

        ctx.shadowColor = "rgba(15, 23, 42, 0.32)";
        ctx.shadowBlur = 14;
        ctx.shadowOffsetX = 3;
        ctx.shadowOffsetY = 6;
        ctx.fillStyle = palette.bg;
        ctx.fillRect(-cellW / 2 + 6, -cellH / 2 + 4, cellW - 12, cellH - 10);

        ctx.shadowColor = "transparent";
        ctx.fillStyle = "rgba(0, 0, 0, 0.05)";
        ctx.fillRect(-cellW / 2 + 6, -cellH / 2 + 4, cellW - 12, 34);

        ctx.beginPath();
        ctx.arc(0, -cellH / 2 + 18, 9, 0, Math.PI * 2);
        ctx.fillStyle = palette.pin;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(-2.5, -cellH / 2 + 15.5, 3, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,255,255,0.65)";
        ctx.fill();

        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillStyle = palette.badge;
        ctx.font =
          'bold 19px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
        ctx.fillText(`# ${note.category}`, -cellW / 2 + 18, -cellH / 2 + 14);

        ctx.fillStyle = "#0f172a";
        ctx.font =
          '600 21px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
        const maxLineW = cellW - 38;
        let line = "";
        let lineY = -cellH / 2 + 52;
        let linesDrawn = 0;
        for (const ch of Array.from(note.content.replace(/\s+/g, " ").trim())) {
          const test = line + ch;
          if (ctx.measureText(test).width > maxLineW && line.length > 0) {
            if (linesDrawn === 3) {
              ctx.fillText(line.slice(0, -1) + "…", -cellW / 2 + 18, lineY);
              linesDrawn += 1;
              break;
            }
            ctx.fillText(line, -cellW / 2 + 18, lineY);
            lineY += 32;
            linesDrawn += 1;
            line = ch;
          } else {
            line = test;
          }
        }
        if (line && linesDrawn < 4) {
          ctx.fillText(line, -cellW / 2 + 18, lineY);
        }

        ctx.restore();
      });
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * East-Wall Large Wooden-Framed Anonymous Sticky Notes Corkboard.
 * Dynamically renders live Realtime sticky notes onto a high-res CanvasTexture.
 */
export function EastStickyNotesBoard3D({
  x,
  y,
  z,
  width,
  height,
  notes,
  hideHtmlOverlays,
  onClickBoard,
}: {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  notes: WallStickyNote[];
  hideHtmlOverlays: boolean;
  onClickBoard: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [boardTex, setBoardTex] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildStickyNotesBoardTexture(notes);
    setBoardTex(tex);
    return () => {
      tex.dispose();
    };
  }, [notes]);

  return (
    <group position={[x, y, z]} rotation={[0, -Math.PI / 2, 0]}>
      {/* Warm Natural Oak Wooden Outer Frame */}
      <mesh
        castShadow
        receiveShadow
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setHovered(false);
          document.body.style.cursor = "auto";
        }}
        onClick={(e) => {
          e.stopPropagation();
          onClickBoard();
        }}
      >
        <boxGeometry args={[width + 0.36, height + 0.36, 0.16]} />
        <meshStandardMaterial
          color={hovered ? "#92572d" : "#784421"}
          roughness={0.55}
          metalness={0.08}
        />
      </mesh>

      {/* Corkboard Surface with Live Tilted Sticky Notes CanvasTexture */}
      <mesh
        position={[0, 0, 0.095]}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setHovered(false);
          document.body.style.cursor = "auto";
        }}
        onClick={(e) => {
          e.stopPropagation();
          onClickBoard();
        }}
      >
        <planeGeometry args={[width, height]} />
        {boardTex ? (
          <meshBasicMaterial
            key={`sticky-board-${boardTex.uuid}`}
            map={boardTex}
            toneMapped={false}
          />
        ) : (
          <meshStandardMaterial color="#cca06d" />
        )}
      </mesh>

      {/* Subtle Wooden Chalk/Pin Tray Below Board */}
      <mesh position={[0, -(height / 2 + 0.22), 0.14]} castShadow>
        <boxGeometry args={[width * 0.72, 0.08, 0.22]} />
        <meshStandardMaterial color="#5c3317" roughness={0.55} />
      </mesh>

      {/* Low-zIndex Hover Tooltip */}
      {hovered && !hideHtmlOverlays && (
        <Html
          position={[0, -(height / 2) + 0.35, 0.24]}
          center
          zIndexRange={[10, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="rounded-full border border-amber-400/60 bg-slate-950/90 px-3 py-1 text-[11px] font-semibold whitespace-nowrap text-amber-200 shadow-lg backdrop-blur-sm">
            點擊開啟「公司匿名建議與靈感牆」（目前 {notes.length} 則）
          </div>
        </Html>
      )}
    </group>
  );
}
