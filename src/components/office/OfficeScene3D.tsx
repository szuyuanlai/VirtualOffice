"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, ThreeEvent, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  clampPosition,
  LOUNGE_BOUNDS,
  MEETING_ROOM_BOUNDS,
  SEAT_ANCHORS,
  type SeatAnchor,
} from "@/lib/office-layout";
import { formatRoleLabel, getStatusIndicator } from "@/lib/format";
import type {
  MemberRole,
  PresenceUserState,
  SeatId,
  WorkspaceMember,
} from "@/types/database";

interface OfficeScene3DProps {
  workspaceName: string;
  posterUrl?: string | null;
  whiteboardText?: string;
  currentMember: WorkspaceMember;
  myOutfitColor: string;
  activeMembers: WorkspaceMember[];
  myPosition: [number, number];
  teleportSeq: number;
  peers: Record<string, PresenceUserState>;
  activeProjectionStream: MediaStream | null;
  hideHtmlOverlays: boolean;
  onMovePosition: (nextPos: [number, number]) => void;
  onClickDesk: (member: WorkspaceMember) => void;
  onClickColleague: (member: WorkspaceMember) => void;
  onClickWardrobe: () => void;
}

/**
 * Generates a crisp fallback brand poster CanvasTexture when the owner hasn't uploaded poster_url yet.
 */
function buildDefaultPosterTexture(workspaceName: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 520;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 1024, 520);
    grad.addColorStop(0, "#1e293b");
    grad.addColorStop(0.55, "#312e81");
    grad.addColorStop(1, "#0f766e");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 520);

    // Subtle geometric accent circles
    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    ctx.beginPath();
    ctx.arc(880, 90, 190, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(140, 460, 150, 0, Math.PI * 2);
    ctx.fill();

    // Accent badge
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    ctx.fillRect(72, 74, 240, 44);
    ctx.fillStyle = "#e0e7ff";
    ctx.font = 'bold 22px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText("VIRTUAL OFFICE", 96, 104);

    // Company Name
    ctx.fillStyle = "#ffffff";
    ctx.font = 'bold 64px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    const title = workspaceName.trim() || "VirtualOffice";
    ctx.fillText(title.slice(0, 14), 72, 248);

    // Subtitle
    ctx.fillStyle = "#cbd5e1";
    ctx.font = '28px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText("歡迎來到團隊專屬遠端虛擬辦公室", 72, 316);

    ctx.fillStyle = "#94a3b8";
    ctx.font = '21px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText("（老闆可於「老闆後台 → 牆面與公告管理」上傳公司 Logo 或海報）", 72, 438);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Dynamically paints Traditional Chinese whiteboard announcements onto an offscreen HTML5 Canvas
 * with proper CJK character-level wrapping to guarantee crisp rendering without missing-glyph boxes.
 */
function buildWhiteboardTexture(whiteboardText: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 540;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    // Clean matte whiteboard surface
    ctx.fillStyle = "#fcfdfe";
    ctx.fillRect(0, 0, 1024, 540);

    // Faint architectural dot grid
    ctx.fillStyle = "#e2e8f0";
    for (let x = 40; x < 1000; x += 48) {
      for (let y = 110; y < 510; y += 48) {
        ctx.fillRect(x, y, 3, 3);
      }
    }

    // Header bar
    ctx.fillStyle = "#eff6ff";
    ctx.fillRect(0, 0, 1024, 84);
    ctx.fillStyle = "#3b82f6";
    ctx.fillRect(0, 80, 1024, 4);

    // Header title
    ctx.fillStyle = "#1e3a8a";
    ctx.font = 'bold 34px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText("公司公告白板", 44, 54);

    // Date pill on right
    ctx.fillStyle = "#64748b";
    ctx.font = '22px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.textAlign = "right";
    ctx.fillText("LIVE 公告看板", 980, 52);
    ctx.textAlign = "left";

    const rawText = (whiteboardText || "").trim();
    const contentToDraw =
      rawText ||
      "歡迎來到 VirtualOffice！\n• 老闆可於後台「牆面與公告管理」即時更新白板公告\n• 點擊地板或使用方向鍵 / WASD 移動角色\n• 進入右側會議室可解鎖多人語音與螢幕投影";

    ctx.fillStyle = rawText ? "#0f172a" : "#475569";
    ctx.font = '30px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';

    const maxWidth = 936;
    const lineHeight = 46;
    const startX = 44;
    let cursorY = 142;
    const maxY = 505;

    const paragraphs = contentToDraw.split(/\r?\n/);

    for (const para of paragraphs) {
      if (cursorY > maxY) break;
      if (para.trim() === "") {
        cursorY += lineHeight * 0.65;
        continue;
      }

      let line = "";
      for (const ch of Array.from(para)) {
        const testLine = line + ch;
        if (ctx.measureText(testLine).width > maxWidth && line.length > 0) {
          ctx.fillText(line, startX, cursorY);
          cursorY += lineHeight;
          line = ch;
          if (cursorY > maxY) break;
        } else {
          line = testLine;
        }
      }
      if (line && cursorY <= maxY) {
        ctx.fillText(line, startX, cursorY);
        cursorY += lineHeight;
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function CompanyPosterWall3D({
  workspaceName,
  posterUrl,
}: {
  workspaceName: string;
  posterUrl?: string | null;
}) {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    let disposed = false;
    let activeTexture: THREE.Texture | null = null;

    const applyFallback = () => {
      if (disposed) return;
      const fallback = buildDefaultPosterTexture(workspaceName);
      activeTexture = fallback;
      setTexture(fallback);
    };

    const trimmedUrl = posterUrl?.trim();
    if (!trimmedUrl) {
      applyFallback();
      return () => {
        disposed = true;
        activeTexture?.dispose();
      };
    }

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (disposed) return;
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      tex.needsUpdate = true;
      activeTexture = tex;
      setTexture(tex);
    };
    img.onerror = () => {
      applyFallback();
    };
    img.src = trimmedUrl;

    return () => {
      disposed = true;
      activeTexture?.dispose();
    };
  }, [posterUrl, workspaceName]);

  return (
    <group position={[-7.2, 2.32, -9.82]}>
      {/* Dark architectural gallery frame */}
      <mesh castShadow receiveShadow>
        <boxGeometry args={[5.5, 2.95, 0.14]} />
        <meshStandardMaterial color="#1e293b" roughness={0.35} metalness={0.3} />
      </mesh>

      {/* Clean gallery mat border */}
      <mesh position={[0, 0, 0.075]}>
        <planeGeometry args={[5.24, 2.7]} />
        <meshStandardMaterial color="#ffffff" roughness={0.9} />
      </mesh>

      {/* Poster / Logo Graphic */}
      <mesh position={[0, 0, 0.082]}>
        <planeGeometry args={[5.02, 2.5]} />
        {texture ? (
          <meshBasicMaterial map={texture} toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#e2e8f0" />
        )}
      </mesh>
    </group>
  );
}

function OfficeWhiteboard3D({ whiteboardText }: { whiteboardText?: string }) {
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildWhiteboardTexture(whiteboardText ?? "");
    setTexture(tex);
    return () => {
      tex.dispose();
    };
  }, [whiteboardText]);

  return (
    <group position={[-0.65, 2.32, -9.82]}>
      {/* Metallic silver aluminum bezel */}
      <mesh castShadow receiveShadow>
        <boxGeometry args={[5.7, 2.95, 0.12]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.35} metalness={0.6} />
      </mesh>

      {/* Dynamic CanvasTexture Whiteboard Surface */}
      <mesh position={[0, 0, 0.068]}>
        <planeGeometry args={[5.44, 2.72]} />
        {texture ? (
          <meshBasicMaterial map={texture} toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#ffffff" />
        )}
      </mesh>

      {/* Marker & Eraser Tray */}
      <mesh position={[0, -1.5, 0.16]} castShadow>
        <boxGeometry args={[5.5, 0.08, 0.24]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.4} metalness={0.5} />
      </mesh>

      {/* Whiteboard Felt Eraser */}
      <mesh position={[-1.9, -1.41, 0.17]} castShadow>
        <boxGeometry args={[0.45, 0.11, 0.14]} />
        <meshStandardMaterial color="#1e3a8a" roughness={0.7} />
      </mesh>

      {/* Red, Blue, Black Markers */}
      {[
        { x: -0.95, color: "#ef4444" },
        { x: -0.42, color: "#2563eb" },
        { x: 0.11, color: "#0f172a" },
      ].map((pen) => (
        <mesh
          key={pen.color}
          position={[pen.x, -1.43, 0.17]}
          rotation={[0, 0, Math.PI / 2]}
          castShadow
        >
          <cylinderGeometry args={[0.032, 0.032, 0.36, 12]} />
          <meshStandardMaterial color={pen.color} roughness={0.35} />
        </mesh>
      ))}
    </group>
  );
}

function WardrobeCabinet3D({
  hideHtmlOverlays,
  onClick,
}: {
  hideHtmlOverlays: boolean;
  onClick: () => void;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <group
      position={[-12.85, 0, -8.45]}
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
        onClick();
      }}
    >
      {/* Main warm oak cabinet body */}
      <mesh position={[0, 1.15, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.55, 2.3, 0.85]} />
        <meshStandardMaterial
          color={hovered ? "#c7d2fe" : "#d6b892"}
          roughness={0.55}
        />
      </mesh>

      {/* Twin matte white cabinet doors */}
      <mesh position={[-0.37, 1.15, 0.44]} castShadow>
        <boxGeometry args={[0.7, 2.12, 0.05]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.4} />
      </mesh>
      <mesh position={[0.37, 1.15, 0.44]} castShadow>
        <boxGeometry args={[0.7, 2.12, 0.05]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.4} />
      </mesh>

      {/* Brass Door Handles */}
      <mesh position={[-0.08, 1.15, 0.49]}>
        <boxGeometry args={[0.04, 0.32, 0.05]} />
        <meshStandardMaterial color="#d97706" metalness={0.8} roughness={0.25} />
      </mesh>
      <mesh position={[0.08, 1.15, 0.49]}>
        <boxGeometry args={[0.04, 0.32, 0.05]} />
        <meshStandardMaterial color="#d97706" metalness={0.8} roughness={0.25} />
      </mesh>

      {hovered && !hideHtmlOverlays && (
        <Html
          position={[0, 2.55, 0]}
          center
          distanceFactor={15}
          zIndexRange={[10, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="rounded-lg border border-indigo-400/50 bg-slate-900/90 px-2.5 py-1 text-[10px] font-semibold whitespace-nowrap text-white shadow-lg">
            點擊開啟更衣室（更換服裝顏色）
          </div>
        </Html>
      )}
    </group>
  );
}

function DeskUnit({
  anchor,
  occupant,
  isMine,
  hideHtmlOverlays,
  onClickDesk,
}: {
  anchor: SeatAnchor;
  occupant?: WorkspaceMember;
  isMine: boolean;
  hideHtmlOverlays: boolean;
  onClickDesk: (member: WorkspaceMember) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [dx, dy, dz] = anchor.deskPos;
  const [cx, cy, cz] = anchor.chairPos;
  const hasSticky = Boolean(occupant?.sticky_note?.trim());

  return (
    <group>
      {/* Desk assembly */}
      <group
        position={[dx, dy, dz]}
        onPointerOver={(e) => {
          e.stopPropagation();
          if (occupant) {
            setHovered(true);
            document.body.style.cursor = "pointer";
          }
        }}
        onPointerOut={() => {
          setHovered(false);
          document.body.style.cursor = "auto";
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (occupant) onClickDesk(occupant);
        }}
      >
        {/* Warm natural oak tabletop */}
        <mesh position={[0, 0.76, 0]} castShadow receiveShadow>
          <boxGeometry args={[2.1, 0.08, 1.05]} />
          <meshStandardMaterial
            color={
              hovered
                ? "#a5b4fc"
                : isMine
                ? "#e0e7ff"
                : occupant
                ? "#e5d3b8"
                : "#e2e8f0"
            }
            roughness={0.5}
          />
        </mesh>

        {/* Charcoal aluminum legs */}
        {[
          [-0.95, 0.38, -0.42],
          [0.95, 0.38, -0.42],
          [-0.95, 0.38, 0.42],
          [0.95, 0.38, 0.42],
        ].map(([lx, ly, lz], i) => (
          <mesh key={i} position={[lx, ly, lz]} castShadow>
            <boxGeometry args={[0.07, 0.76, 0.07]} />
            <meshStandardMaterial color="#334155" roughness={0.6} />
          </mesh>
        ))}

        {/* Sleek Slim Rear Monitor Stand (flat base + thin rear neck behind bezel, zero screen clipping) */}
        <mesh position={[0, 0.81, -0.25]} castShadow receiveShadow>
          <boxGeometry args={[0.32, 0.02, 0.16]} />
          <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.35} />
        </mesh>
        <mesh position={[0, 0.96, -0.245]} castShadow>
          <boxGeometry args={[0.07, 0.3, 0.025]} />
          <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.35} />
        </mesh>
        <mesh position={[0, 1.1, -0.232]}>
          <boxGeometry args={[0.14, 0.12, 0.018]} />
          <meshStandardMaterial color="#334155" roughness={0.5} />
        </mesh>
        {/* Monitor bezel */}
        <mesh position={[0, 1.15, -0.2]} castShadow>
          <boxGeometry args={[0.96, 0.52, 0.05]} />
          <meshStandardMaterial color="#1e293b" />
        </mesh>
        {/* Screen display surface */}
        <mesh position={[0, 1.15, -0.173]}>
          <planeGeometry args={[0.88, 0.44]} />
          <meshStandardMaterial
            color={occupant ? (isMine ? "#38bdf8" : "#6366f1") : "#cbd5e1"}
            emissive={occupant ? (isMine ? "#0284c7" : "#4338ca") : "#000000"}
            emissiveIntensity={occupant ? 0.35 : 0}
          />
        </mesh>

        {/* Keyboard */}
        <mesh position={[0, 0.81, 0.14]} castShadow>
          <boxGeometry args={[0.56, 0.025, 0.19]} />
          <meshStandardMaterial color="#475569" />
        </mesh>

        {/* Public Yellow Sticky Note pinned on monitor corner */}
        {hasSticky && (
          <mesh position={[0.42, 1.24, -0.16]} rotation={[0, 0, -0.08]}>
            <boxGeometry args={[0.17, 0.17, 0.02]} />
            <meshStandardMaterial
              color="#fde047"
              emissive="#facc15"
              emissiveIntensity={0.2}
            />
          </mesh>
        )}

        {/* Hover-only seat label (hidden whenever any Modal is open, low z-index) */}
        {hovered && !hideHtmlOverlays && (
          <Html
            position={[0, 1.68, -0.2]}
            center
            distanceFactor={16}
            zIndexRange={[10, 0]}
            style={{ pointerEvents: "none" }}
          >
            <div className="rounded-lg border border-slate-700/80 bg-slate-950/90 px-2 py-0.5 font-mono text-[10px] whitespace-nowrap text-slate-200 shadow-lg">
              {anchor.id}
              {occupant ? ` · ${occupant.display_name}` : " · 空位"}
            </div>
          </Html>
        )}
      </group>

      {/* Modern Ergonomic Chair */}
      <group position={[cx, cy, cz]}>
        <mesh position={[0, 0.45, 0]} castShadow>
          <cylinderGeometry args={[0.32, 0.32, 0.08, 16]} />
          <meshStandardMaterial
            color={isMine ? "#4f46e5" : "#475569"}
            roughness={0.55}
          />
        </mesh>
        <mesh position={[0, 0.22, 0]}>
          <cylinderGeometry args={[0.05, 0.05, 0.42, 8]} />
          <meshStandardMaterial color="#334155" />
        </mesh>
        <mesh position={[0, 0.76, 0.26]} castShadow>
          <boxGeometry args={[0.54, 0.55, 0.08]} />
          <meshStandardMaterial
            color={isMine ? "#4f46e5" : "#475569"}
            roughness={0.55}
          />
        </mesh>
      </group>
    </group>
  );
}

function ProjectionScreen3D({ stream }: { stream: MediaStream | null }) {
  const [videoTexture, setVideoTexture] = useState<THREE.VideoTexture | null>(
    null
  );

  useEffect(() => {
    if (!stream) {
      setVideoTexture(null);
      return;
    }

    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    void video.play().catch(() => {});

    const tex = new THREE.VideoTexture(video);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    setVideoTexture(tex);

    return () => {
      tex.dispose();
      video.pause();
      video.srcObject = null;
    };
  }, [stream]);

  return (
    <group position={[9.1, 2.32, -9.82]}>
      {/* Dark bezel frame */}
      <mesh castShadow>
        <boxGeometry args={[5.4, 2.95, 0.14]} />
        <meshStandardMaterial color="#1e293b" roughness={0.35} metalness={0.4} />
      </mesh>

      {/* Live Projection Canvas */}
      <mesh position={[0, 0, 0.08]}>
        <planeGeometry args={[5.12, 2.7]} />
        {videoTexture ? (
          <meshBasicMaterial map={videoTexture} toneMapped={false} />
        ) : (
          <meshStandardMaterial
            color="#0f172a"
            emissive="#0ea5e9"
            emissiveIntensity={0.18}
          />
        )}
      </mesh>
    </group>
  );
}

/**
 * 3-Tier Role 3D Avatar Model (member / manager / owner) with live outfit_color customization.
 */
function AvatarMesh({
  x,
  z,
  displayName,
  role,
  jobTitle,
  outfitColor,
  statusNote,
  isDnd,
  isSelf,
  hideHtmlOverlays,
  onClick,
}: {
  x: number;
  z: number;
  displayName: string;
  role: MemberRole;
  jobTitle?: string;
  outfitColor: string;
  statusNote: string;
  isDnd: boolean;
  isSelf: boolean;
  hideHtmlOverlays: boolean;
  onClick?: () => void;
}) {
  const groupRef = useRef<THREE.Group | null>(null);
  const posRef = useRef(new THREE.Vector3(x, 0, z));
  const [hovered, setHovered] = useState(false);

  useFrame((_, delta) => {
    const grp = groupRef.current;
    if (!grp) return;
    const target = new THREE.Vector3(x, 0, z);
    const dx = target.x - posRef.current.x;
    const dz = target.z - posRef.current.z;
    const dist = Math.hypot(dx, dz);

    if (dist > 0.01) {
      const step = Math.min(1, delta * 9);
      posRef.current.lerp(target, step);
      grp.position.set(posRef.current.x, 0, posRef.current.z);
      const angle = Math.atan2(dx, dz);
      grp.rotation.y = angle;
    } else {
      grp.position.set(x, 0, z);
    }
  });

  const indicator = getStatusIndicator(isDnd, statusNote);
  const primaryColor = outfitColor || "#3b82f6";

  return (
    <group
      ref={groupRef}
      position={[x, 0, z]}
      onPointerOver={(e) => {
        if (!isSelf && onClick) {
          e.stopPropagation();
          setHovered(true);
          document.body.style.cursor = "pointer";
        }
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = "auto";
      }}
      onClick={(e) => {
        if (!isSelf && onClick) {
          e.stopPropagation();
          onClick();
        }
      }}
    >
      {/* Ground selection ring (Owner gets subtle golden halo ring) */}
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.42, 0.54, 28]} />
        <meshBasicMaterial
          color={
            role === "owner"
              ? "#f59e0b"
              : isSelf
              ? "#4f46e5"
              : hovered
              ? "#10b981"
              : indicator.hex
          }
          transparent
          opacity={role === "owner" || isSelf || hovered ? 0.85 : 0.5}
        />
      </mesh>

      {/* Dark Trousers (Twin Legs) */}
      <mesh position={[-0.12, 0.25, 0]} castShadow>
        <capsuleGeometry args={[0.095, 0.26, 6, 12]} />
        <meshStandardMaterial
          color={role === "owner" ? "#0f172a" : "#1e293b"}
          roughness={0.65}
        />
      </mesh>
      <mesh position={[0.12, 0.25, 0]} castShadow>
        <capsuleGeometry args={[0.095, 0.26, 6, 12]} />
        <meshStandardMaterial
          color={role === "owner" ? "#0f172a" : "#1e293b"}
          roughness={0.65}
        />
      </mesh>

      {/* --- ROLE-SPECIFIC UPPER BODY OUTFIT --- */}
      {role === "owner" ? (
        /* OWNER: Formal Suit Blazer + White Shirt + Tie + Gold Brooch + Mini Golden Crown */
        <group>
          {/* Tailored Suit Blazer Torso */}
          <mesh position={[0, 0.76, 0]} castShadow>
            <boxGeometry args={[0.56, 0.62, 0.32]} />
            <meshStandardMaterial
              color={primaryColor}
              roughness={0.38}
              emissive={hovered ? primaryColor : "#000000"}
              emissiveIntensity={hovered ? 0.25 : 0}
            />
          </mesh>
          {/* Structured Blazer Sleeves */}
          <mesh position={[-0.34, 0.74, 0]} rotation={[0, 0, 0.14]} castShadow>
            <capsuleGeometry args={[0.085, 0.36, 6, 12]} />
            <meshStandardMaterial color={primaryColor} roughness={0.38} />
          </mesh>
          <mesh position={[0.34, 0.74, 0]} rotation={[0, 0, -0.14]} castShadow>
            <capsuleGeometry args={[0.085, 0.36, 6, 12]} />
            <meshStandardMaterial color={primaryColor} roughness={0.38} />
          </mesh>
          {/* Crisp White Inner Dress Shirt V-Front */}
          <mesh position={[0, 0.86, 0.165]}>
            <boxGeometry args={[0.2, 0.38, 0.025]} />
            <meshStandardMaterial color="#ffffff" roughness={0.4} />
          </mesh>
          {/* Formal Suit Lapels (Left & Right) */}
          <mesh position={[-0.12, 0.9, 0.172]} rotation={[0, 0, -0.22]}>
            <boxGeometry args={[0.08, 0.3, 0.03]} />
            <meshStandardMaterial color={primaryColor} roughness={0.3} />
          </mesh>
          <mesh position={[0.12, 0.9, 0.172]} rotation={[0, 0, 0.22]}>
            <boxGeometry args={[0.08, 0.3, 0.03]} />
            <meshStandardMaterial color={primaryColor} roughness={0.3} />
          </mesh>
          {/* Silk Necktie */}
          <mesh position={[0, 0.83, 0.182]}>
            <boxGeometry args={[0.065, 0.34, 0.02]} />
            <meshStandardMaterial color="#991b1b" roughness={0.3} />
          </mesh>
          {/* Metallic Gold Chest Brooch */}
          <mesh position={[0.16, 0.88, 0.19]}>
            <sphereGeometry args={[0.038, 12, 12]} />
            <meshStandardMaterial
              color="#facc15"
              metalness={0.92}
              roughness={0.15}
            />
          </mesh>
        </group>
      ) : role === "manager" ? (
        /* MANAGER: White Collared Dress Shirt + Layered Vest (outfitColor) + Silver ID Badge */
        <group>
          {/* Crisp White Collared Shirt Base + White Sleeves */}
          <mesh position={[0, 0.77, 0]} castShadow>
            <boxGeometry args={[0.48, 0.58, 0.28]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.45} />
          </mesh>
          <mesh position={[-0.31, 0.74, 0]} rotation={[0, 0, 0.15]} castShadow>
            <capsuleGeometry args={[0.08, 0.34, 6, 12]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.45} />
          </mesh>
          <mesh position={[0.31, 0.74, 0]} rotation={[0, 0, -0.15]} castShadow>
            <capsuleGeometry args={[0.08, 0.34, 6, 12]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.45} />
          </mesh>
          {/* Tailored Layered Vest / Waistcoat */}
          <mesh position={[0, 0.74, 0]} castShadow>
            <boxGeometry args={[0.52, 0.48, 0.31]} />
            <meshStandardMaterial
              color={primaryColor}
              roughness={0.42}
              emissive={hovered ? primaryColor : "#000000"}
              emissiveIntensity={hovered ? 0.25 : 0}
            />
          </mesh>
          {/* White Shirt Collar Flaps */}
          <mesh position={[-0.08, 1.03, 0.13]} rotation={[0.2, 0, -0.35]}>
            <boxGeometry args={[0.12, 0.08, 0.04]} />
            <meshStandardMaterial color="#ffffff" roughness={0.35} />
          </mesh>
          <mesh position={[0.08, 1.03, 0.13]} rotation={[0.2, 0, 0.35]}>
            <boxGeometry args={[0.12, 0.08, 0.04]} />
            <meshStandardMaterial color="#ffffff" roughness={0.35} />
          </mesh>
          {/* Metallic Silver Manager ID Badge on Chest */}
          <mesh position={[0.15, 0.84, 0.17]}>
            <boxGeometry args={[0.09, 0.12, 0.02]} />
            <meshStandardMaterial
              color="#e2e8f0"
              metalness={0.85}
              roughness={0.2}
            />
          </mesh>
          <mesh position={[0.15, 0.91, 0.172]}>
            <boxGeometry args={[0.04, 0.025, 0.025]} />
            <meshStandardMaterial color="#38bdf8" metalness={0.5} />
          </mesh>
        </group>
      ) : (
        /* MEMBER: Clean Casual Crewneck Shirt + Rounded Sleeves */
        <group>
          <mesh position={[0, 0.76, 0]} castShadow>
            <capsuleGeometry args={[0.24, 0.34, 8, 16]} />
            <meshStandardMaterial
              color={primaryColor}
              roughness={0.48}
              emissive={hovered ? primaryColor : "#000000"}
              emissiveIntensity={hovered ? 0.25 : 0}
            />
          </mesh>
          <mesh position={[-0.29, 0.74, 0]} rotation={[0, 0, 0.2]} castShadow>
            <capsuleGeometry args={[0.075, 0.3, 6, 12]} />
            <meshStandardMaterial color={primaryColor} roughness={0.48} />
          </mesh>
          <mesh position={[0.29, 0.74, 0]} rotation={[0, 0, -0.2]} castShadow>
            <capsuleGeometry args={[0.075, 0.3, 6, 12]} />
            <meshStandardMaterial color={primaryColor} roughness={0.48} />
          </mesh>
          {/* Subtle White Crewneck Rim */}
          <mesh position={[0, 1.03, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.14, 0.025, 8, 20]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.5} />
          </mesh>
        </group>
      )}

      {/* Head */}
      <mesh position={[0, 1.32, 0]} castShadow>
        <sphereGeometry args={[0.24, 20, 20]} />
        <meshStandardMaterial color="#fde8d7" roughness={0.45} />
      </mesh>

      {/* Directional Visor / Glasses */}
      <mesh position={[0, 1.34, 0.2]}>
        <boxGeometry args={[0.22, 0.07, 0.05]} />
        <meshStandardMaterial color="#1e293b" roughness={0.25} />
      </mesh>

      {/* Owner Mini Golden Crown */}
      {role === "owner" && (
        <group position={[0, 1.58, 0]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.15, 0.13, 0.08, 16]} />
            <meshStandardMaterial
              color="#fbbf24"
              metalness={0.9}
              roughness={0.18}
            />
          </mesh>
          {[-0.09, 0, 0.09].map((cx, i) => (
            <mesh
              key={i}
              position={[cx, 0.075, i === 1 ? 0.08 : -0.04]}
              castShadow
            >
              <coneGeometry args={[0.045, 0.09, 6]} />
              <meshStandardMaterial
                color="#facc15"
                metalness={0.92}
                roughness={0.15}
              />
            </mesh>
          ))}
        </group>
      )}

      {/* Overhead Floating Name + Unified Status Light + Note (low zIndexRange, hidden when Modal open) */}
      {!hideHtmlOverlays && (
        <Html
          position={[0, role === "owner" ? 2.15 : 1.98, 0]}
          center
          distanceFactor={15}
          zIndexRange={[10, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="flex flex-col items-center gap-0.5 select-none">
            <div className="flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900/90 px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-white shadow-md">
              <span
                className={`h-2 w-2 rounded-full ${indicator.dotClass}`}
              />
              <span>
                {displayName}
                {isSelf ? " (我)" : ""}
              </span>
              <span className="rounded bg-white/10 px-1 text-[9px] text-slate-200">
                {jobTitle?.trim() || formatRoleLabel(role)}
              </span>
              {isDnd && (
                <span className="rounded bg-red-500/25 px-1 text-[9px] text-red-300">
                  勿擾
                </span>
              )}
            </div>
            {statusNote && (
              <div className="max-w-[140px] truncate rounded-md bg-white/90 px-1.5 py-0.5 text-[9px] font-medium text-slate-700 shadow-sm ring-1 ring-slate-200">
                {statusNote}
              </div>
            )}
          </div>
        </Html>
      )}
    </group>
  );
}

function OfficeWorld({
  workspaceName,
  posterUrl,
  whiteboardText,
  currentMember,
  myOutfitColor,
  activeMembers,
  myPosition,
  teleportSeq,
  peers,
  activeProjectionStream,
  hideHtmlOverlays,
  onMovePosition,
  onClickDesk,
  onClickColleague,
  onClickWardrobe,
}: OfficeScene3DProps) {
  const myPosRef = useRef<[number, number]>(myPosition);
  const targetPosRef = useRef<[number, number] | null>(null);
  const [clickMarker, setClickMarker] = useState<[number, number] | null>(null);
  const keysRef = useRef<Set<string>>(new Set());
  const lastBroadcastPosRef = useRef<[number, number]>(myPosition);

  useEffect(() => {
    myPosRef.current = myPosition;
    targetPosRef.current = null;
    setClickMarker(null);
    lastBroadcastPosRef.current = myPosition;
  }, [teleportSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const k = e.key.toLowerCase();
      if (
        [
          "arrowup",
          "arrowdown",
          "arrowleft",
          "arrowright",
          "w",
          "a",
          "s",
          "d",
        ].includes(k)
      ) {
        keysRef.current.add(k);
        targetPosRef.current = null;
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.key.toLowerCase());
    };
    const handleBlur = () => {
      keysRef.current.clear();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, []);

  useFrame((_, delta) => {
    const speed = 5.4;
    let [x, z] = myPosRef.current;
    let moved = false;

    const keys = keysRef.current;
    let vx = 0;
    let vz = 0;
    if (keys.has("arrowup") || keys.has("w")) vz -= 1;
    if (keys.has("arrowdown") || keys.has("s")) vz += 1;
    if (keys.has("arrowleft") || keys.has("a")) vx -= 1;
    if (keys.has("arrowright") || keys.has("d")) vx += 1;

    if (vx !== 0 || vz !== 0) {
      const len = Math.hypot(vx, vz);
      x += (vx / len) * speed * delta;
      z += (vz / len) * speed * delta;
      [x, z] = clampPosition(x, z);
      moved = true;
    } else if (targetPosRef.current) {
      const [tx, tz] = targetPosRef.current;
      const dx = tx - x;
      const dz = tz - z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 0.12) {
        x = tx;
        z = tz;
        targetPosRef.current = null;
        setClickMarker(null);
        moved = true;
      } else {
        const step = Math.min(dist, speed * delta);
        x += (dx / dist) * step;
        z += (dz / dist) * step;
        [x, z] = clampPosition(x, z);
        moved = true;
      }
    }

    if (moved) {
      myPosRef.current = [x, z];
      const [lx, lz] = lastBroadcastPosRef.current;
      if (Math.hypot(x - lx, z - lz) > 0.08 || !targetPosRef.current) {
        lastBroadcastPosRef.current = [x, z];
        onMovePosition([x, z]);
      }
    }
  });

  const occupantBySeat = useMemo(() => {
    const map = new Map<SeatId, WorkspaceMember>();
    activeMembers.forEach((m) => {
      if (m.seat_id) map.set(m.seat_id, m);
    });
    return map;
  }, [activeMembers]);

  const memberById = useMemo(() => {
    const map = new Map<string, WorkspaceMember>();
    activeMembers.forEach((m) => map.set(m.id, m));
    return map;
  }, [activeMembers]);

  const otherPeers = useMemo(
    () =>
      Object.values(peers).filter((p) => p.memberId !== currentMember.id),
    [currentMember.id, peers]
  );

  const myPeer = peers[currentMember.id];

  function handleFloorClick(e: ThreeEvent<MouseEvent>) {
    e.stopPropagation();
    const clamped = clampPosition(e.point.x, e.point.z);
    targetPosRef.current = clamped;
    setClickMarker(clamped);
  }

  return (
    <>
      {/* Bright Modern Studio White Background & Balanced Architectural Lighting */}
      <color attach="background" args={["#f4f6f9"]} />
      <hemisphereLight args={["#ffffff", "#dbe3ee", 0.95]} />
      <ambientLight intensity={0.42} />
      <directionalLight
        position={[12, 22, 14]}
        intensity={1.1}
        castShadow
        shadow-bias={-0.0004}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-18}
        shadow-camera-right={18}
        shadow-camera-top={15}
        shadow-camera-bottom={-15}
      />
      <directionalLight
        position={[-10, 12, -8]}
        intensity={0.32}
        color="#e0e7ff"
      />

      {/* Bright Light-Gray Architectural Floor */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0, 0]}
        receiveShadow
        onClick={handleFloorClick}
      >
        <planeGeometry args={[28, 20]} />
        <meshStandardMaterial color="#eef2f7" roughness={0.88} />
      </mesh>
      <gridHelper args={[28, 28, "#cbd5e1", "#dde4ee"]} position={[0, 0.01, 0]} />

      {/* Clean White Architectural Walls with Soft Gray Baseboard */}
      {/* North Feature Wall (tall enough for Poster Frame + Whiteboard + Projection Screen) */}
      <mesh position={[0, 2.1, -10.05]} receiveShadow>
        <boxGeometry args={[28.5, 4.2, 0.28]} />
        <meshStandardMaterial color="#ffffff" roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.14, -9.89]}>
        <boxGeometry args={[28.2, 0.28, 0.06]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.6} />
      </mesh>
      {/* Left & Right Perimeter Low Walls */}
      <mesh position={[-14.05, 0.75, 0]} receiveShadow>
        <boxGeometry args={[0.28, 1.5, 20.2]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.85} />
      </mesh>
      <mesh position={[-13.89, 0.12, 0]}>
        <boxGeometry args={[0.06, 0.24, 20]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.6} />
      </mesh>
      <mesh position={[14.05, 0.75, 0]} receiveShadow>
        <boxGeometry args={[0.28, 1.5, 20.2]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.85} />
      </mesh>
      <mesh position={[13.89, 0.12, 0]}>
        <boxGeometry args={[0.06, 0.24, 20]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.6} />
      </mesh>

      {/* --- NORTH FEATURE WALL: Left Company Poster Frame + Right Editable Whiteboard --- */}
      <CompanyPosterWall3D
        workspaceName={workspaceName}
        posterUrl={posterUrl}
      />
      <OfficeWhiteboard3D whiteboardText={whiteboardText} />

      {/* Clickable 3D Wardrobe Cabinet in Northwest Corner */}
      <WardrobeCabinet3D
        hideHtmlOverlays={hideHtmlOverlays}
        onClick={onClickWardrobe}
      />

      {/* --- ZONE 1: 10 Dedicated Workstations --- */}
      <mesh
        position={[-4.0, 0.015, -2.9]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[16.2, 9.8]} />
        <meshStandardMaterial color="#e5ecf4" roughness={0.92} />
      </mesh>

      {SEAT_ANCHORS.map((anchor) => {
        const occ = occupantBySeat.get(anchor.id);
        return (
          <DeskUnit
            key={anchor.id}
            anchor={anchor}
            occupant={occ}
            isMine={occ?.id === currentMember.id}
            hideHtmlOverlays={hideHtmlOverlays}
            onClickDesk={onClickDesk}
          />
        );
      })}

      {/* --- ZONE 2: Shared Lounge Buffer Area --- */}
      <group>
        <mesh
          position={[
            (LOUNGE_BOUNDS.minX + LOUNGE_BOUNDS.maxX) / 2,
            0.02,
            (LOUNGE_BOUNDS.minZ + LOUNGE_BOUNDS.maxZ) / 2,
          ]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
        >
          <planeGeometry
            args={[
              LOUNGE_BOUNDS.maxX - LOUNGE_BOUNDS.minX,
              LOUNGE_BOUNDS.maxZ - LOUNGE_BOUNDS.minZ,
            ]}
          />
          <meshStandardMaterial color="#d8efe8" roughness={0.9} />
        </mesh>

        {/* Lounge Sofas */}
        <mesh position={[-9.5, 0.35, 7.6]} castShadow receiveShadow>
          <boxGeometry args={[3.4, 0.55, 1.0]} />
          <meshStandardMaterial color="#0f766e" roughness={0.75} />
        </mesh>
        <mesh position={[-9.5, 0.72, 8.0]} castShadow>
          <boxGeometry args={[3.4, 0.5, 0.22]} />
          <meshStandardMaterial color="#115e59" roughness={0.75} />
        </mesh>

        {/* Light Oak Cafe Round Tables */}
        {[
          [-5.2, 6.2],
          [-1.2, 6.2],
        ].map(([tx, tz], idx) => (
          <group key={idx} position={[tx, 0, tz]}>
            <mesh position={[0, 0.72, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[0.9, 0.9, 0.08, 24]} />
              <meshStandardMaterial color="#d4a373" roughness={0.55} />
            </mesh>
            <mesh position={[0, 0.36, 0]} castShadow>
              <cylinderGeometry args={[0.1, 0.14, 0.72, 12]} />
              <meshStandardMaterial color="#475569" />
            </mesh>
          </group>
        ))}

        {/* Marble & Oak Coffee Bar Counter */}
        <mesh position={[1.8, 0.5, 7.5]} castShadow receiveShadow>
          <boxGeometry args={[2.2, 0.96, 0.9]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.45} />
        </mesh>
        <mesh position={[1.8, 1.01, 7.5]} castShadow>
          <boxGeometry args={[2.26, 0.08, 0.96]} />
          <meshStandardMaterial color="#c89f72" roughness={0.5} />
        </mesh>

        {/* Potted Plants */}
        {[
          [-12.0, 8.2],
          [3.0, 4.0],
        ].map(([px, pz], idx) => (
          <group key={idx} position={[px, 0, pz]}>
            <mesh position={[0, 0.25, 0]} castShadow>
              <cylinderGeometry args={[0.3, 0.22, 0.5, 12]} />
              <meshStandardMaterial color="#e2e8f0" roughness={0.6} />
            </mesh>
            <mesh position={[0, 0.8, 0]} castShadow>
              <dodecahedronGeometry args={[0.45]} />
              <meshStandardMaterial color="#16a34a" roughness={0.75} />
            </mesh>
          </group>
        ))}
      </group>

      {/* --- ZONE 3: Meeting Room + Virtual Projection Screen --- */}
      <group>
        <mesh
          position={[
            (MEETING_ROOM_BOUNDS.minX + MEETING_ROOM_BOUNDS.maxX) / 2,
            0.02,
            (MEETING_ROOM_BOUNDS.minZ + MEETING_ROOM_BOUNDS.maxZ) / 2,
          ]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
        >
          <planeGeometry
            args={[
              MEETING_ROOM_BOUNDS.maxX - MEETING_ROOM_BOUNDS.minX,
              MEETING_ROOM_BOUNDS.maxZ - MEETING_ROOM_BOUNDS.minZ,
            ]}
          />
          <meshStandardMaterial color="#dce8f6" roughness={0.88} />
        </mesh>

        {/* Frosted Glass Partition Walls with Aluminum Frame */}
        <mesh position={[4.9, 1.25, -5.0]}>
          <boxGeometry args={[0.1, 2.5, 7.6]} />
          <meshStandardMaterial
            color="#38bdf8"
            transparent
            opacity={0.22}
            roughness={0.15}
          />
        </mesh>
        <mesh position={[4.9, 2.52, -5.0]}>
          <boxGeometry args={[0.14, 0.08, 7.64]} />
          <meshStandardMaterial color="#64748b" metalness={0.4} />
        </mesh>
        <mesh position={[4.9, 1.25, 5.4]}>
          <boxGeometry args={[0.1, 2.5, 7.0]} />
          <meshStandardMaterial
            color="#38bdf8"
            transparent
            opacity={0.22}
            roughness={0.15}
          />
        </mesh>
        <mesh position={[4.9, 2.52, 5.4]}>
          <boxGeometry args={[0.14, 0.08, 7.04]} />
          <meshStandardMaterial color="#64748b" metalness={0.4} />
        </mesh>

        {/* Bright Architectural Conference Table */}
        <mesh position={[9.1, 0.76, -1.2]} castShadow receiveShadow>
          <boxGeometry args={[3.4, 0.1, 7.2]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.35} />
        </mesh>
        <mesh position={[9.1, 0.38, -3.6]} castShadow>
          <boxGeometry args={[1.8, 0.74, 0.28]} />
          <meshStandardMaterial color="#334155" />
        </mesh>
        <mesh position={[9.1, 0.38, 1.2]} castShadow>
          <boxGeometry args={[1.8, 0.74, 0.28]} />
          <meshStandardMaterial color="#334155" />
        </mesh>

        {/* Live 3D Virtual Projection Screen */}
        <ProjectionScreen3D stream={activeProjectionStream} />
      </group>

      {/* Floor Click Target Ripple */}
      {clickMarker && (
        <mesh
          position={[clickMarker[0], 0.04, clickMarker[1]]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[0.25, 0.42, 24]} />
          <meshBasicMaterial color="#4f46e5" transparent opacity={0.8} />
        </mesh>
      )}

      {/* Current User 3-Tier Avatar */}
      <AvatarMesh
        x={myPosition[0]}
        z={myPosition[1]}
        displayName={currentMember.display_name}
        role={currentMember.role}
        jobTitle={currentMember.job_title}
        outfitColor={myOutfitColor || currentMember.outfit_color || "#3b82f6"}
        statusNote={myPeer?.statusNote ?? currentMember.status_note}
        isDnd={myPeer?.isDnd ?? currentMember.is_dnd}
        isSelf
        hideHtmlOverlays={hideHtmlOverlays}
      />

      {/* Online Colleagues 3-Tier Avatars */}
      {otherPeers.map((peer) => {
        const mem = memberById.get(peer.memberId);
        return (
          <AvatarMesh
            key={peer.memberId}
            x={peer.x}
            z={peer.z}
            displayName={peer.displayName}
            role={mem?.role ?? peer.role}
            jobTitle={mem?.job_title || peer.jobTitle}
            outfitColor={
              peer.outfitColor || mem?.outfit_color || peer.avatarColor || "#3b82f6"
            }
            statusNote={peer.statusNote}
            isDnd={peer.isDnd}
            isSelf={false}
            hideHtmlOverlays={hideHtmlOverlays}
            onClick={mem ? () => onClickColleague(mem) : undefined}
          />
        );
      })}

      {/* Isometric Top-Down Orbit Camera */}
      <OrbitControls
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI / 2.25}
        minPolarAngle={0.35}
        minDistance={8}
        maxDistance={32}
        target={[0, 0, 0]}
      />
    </>
  );
}

export function OfficeScene3D(props: OfficeScene3DProps) {
  return (
    <div className="relative z-0 h-full w-full isolate">
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ position: [0, 16.5, 17.5], fov: 42 }}
      >
        <OfficeWorld {...props} />
      </Canvas>
    </div>
  );
}
