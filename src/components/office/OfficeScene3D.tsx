"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, ThreeEvent, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  clampDynamicPosition,
  type DepartmentBand,
  type DynamicDeskPlacement,
  type DynamicOfficeLayout,
  type WallDoorAnchor,
} from "@/lib/office-layout";
import { getDeskPalette, getWallPalette } from "@/lib/office-theme";
import { buildFloorTexture } from "@/lib/office-theme-3d";
import { AvatarMesh3D } from "./AvatarMesh3D";
import type {
  DeskTheme,
  FloorStyle,
  PresenceUserState,
  WallColor,
  WorkspaceMember,
} from "@/types/database";

export interface OfficeScene3DProps {
  layout: DynamicOfficeLayout;
  workspaceName: string;
  posterUrl?: string | null;
  whiteboardText?: string;
  welcomeBanner?: string;
  floorStyle?: FloorStyle;
  wallColor?: WallColor;
  deskTheme?: DeskTheme;
  activeMeetingCount: number;
  currentMember: WorkspaceMember;
  myOutfitColor: string;
  activeMembers: WorkspaceMember[];
  myPosition: [number, number];
  teleportSeq: number;
  peers: Record<string, PresenceUserState>;
  hideHtmlOverlays: boolean;
  onMovePosition: (nextPos: [number, number]) => void;
  onClickDesk: (member: WorkspaceMember) => void;
  onClickColleague: (member: WorkspaceMember) => void;
  onTriggerOwnerDoor: () => void;
  onTriggerMeetingDoor: () => void;
}

/**
 * Fallback welcome poster CanvasTexture when poster_url is empty.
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

    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    ctx.beginPath();
    ctx.arc(880, 90, 190, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    ctx.fillRect(72, 74, 240, 44);
    ctx.fillStyle = "#e0e7ff";
    ctx.font =
      'bold 22px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText("VIRTUAL OFFICE", 96, 104);

    ctx.fillStyle = "#ffffff";
    ctx.font =
      'bold 64px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText(
      (workspaceName.trim() || "VirtualOffice").slice(0, 14),
      72,
      248
    );

    ctx.fillStyle = "#cbd5e1";
    ctx.font =
      '28px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText("歡迎來到團隊專屬遠端虛擬辦公室", 72, 316);

    ctx.fillStyle = "#94a3b8";
    ctx.font =
      '21px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText(
      "（老闆可進入左側「老闆辦公室」或老闆後台客製化海報、地板與牆色）",
      72,
      438
    );
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Dynamic CanvasTexture for Traditional Chinese Office Whiteboard.
 */
function buildWhiteboardTexture(whiteboardText: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 540;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.fillStyle = "#fcfdfe";
    ctx.fillRect(0, 0, 1024, 540);

    ctx.fillStyle = "#e2e8f0";
    for (let x = 40; x < 1000; x += 48) {
      for (let y = 110; y < 510; y += 48) {
        ctx.fillRect(x, y, 3, 3);
      }
    }

    ctx.fillStyle = "#eff6ff";
    ctx.fillRect(0, 0, 1024, 84);
    ctx.fillStyle = "#3b82f6";
    ctx.fillRect(0, 80, 1024, 4);

    ctx.fillStyle = "#1e3a8a";
    ctx.font =
      'bold 34px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText("公司公告白板", 44, 54);

    ctx.fillStyle = "#64748b";
    ctx.font =
      '22px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.textAlign = "right";
    ctx.fillText("LIVE 公告看板", 980, 52);
    ctx.textAlign = "left";

    const rawText = (whiteboardText || "").trim();
    const contentToDraw =
      rawText ||
      "歡迎來到 VirtualOffice！\n• 部門辦公區採用面對面併桌設計，促進團隊即時協作\n• 左側大門通往「老闆專屬辦公室」（含空間裝潢客製化）\n• 右側大門通往「多間獨立會議室」（支援動態人數桌椅）";

    ctx.fillStyle = rawText ? "#0f172a" : "#475569";
    ctx.font =
      '30px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';

    const maxWidth = 936;
    const lineHeight = 46;
    const startX = 44;
    let cursorY = 142;
    const maxY = 505;

    for (const para of contentToDraw.split(/\r?\n/)) {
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

/**
 * Sleek lobby welcome banner marquee texture mounted high above poster & whiteboard.
 */
function buildWelcomeBannerTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 120;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 1280, 0);
    grad.addColorStop(0, "#0f172a");
    grad.addColorStop(0.5, "#1e293b");
    grad.addColorStop(1, "#0f172a");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1280, 120);

    ctx.fillStyle = "#6366f1";
    ctx.fillRect(0, 0, 1280, 6);
    ctx.fillRect(0, 114, 1280, 6);

    ctx.textAlign = "center";
    ctx.fillStyle = "#f8fafc";
    ctx.font =
      'bold 44px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText(text.slice(0, 34), 640, 76);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Crisp 3D Desk Nameplate CanvasTexture showing Employee Name (or "空位") + Seat ID.
 */
function buildDeskNameplateTexture(
  name: string | null,
  seatId: string | null,
  variant: "owner" | "manager" | "employee"
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 148;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const bg =
      variant === "owner"
        ? "#1c1917"
        : variant === "manager"
        ? "#0f172a"
        : name
        ? "#1e293b"
        : "#cbd5e1";
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 148);

    ctx.fillStyle =
      variant === "owner"
        ? "#f59e0b"
        : variant === "manager"
        ? "#06b6d4"
        : name
        ? "#6366f1"
        : "#94a3b8";
    ctx.fillRect(0, 0, 512, 14);

    ctx.textAlign = "center";
    ctx.fillStyle = name ? "#ffffff" : "#475569";
    ctx.font =
      'bold 54px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
    ctx.fillText((name || "空位").slice(0, 8), 256, 86);

    if (seatId) {
      ctx.fillStyle =
        variant === "owner"
          ? "#fcd34d"
          : name
          ? "#94a3b8"
          : "#64748b";
      ctx.font = "bold 26px monospace";
      ctx.fillText(seatId, 256, 128);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Floor/Door architectural signage CanvasTexture (never bleeds over UI modals).
 */
function buildSignPlaqueTexture(
  title: string,
  subtitle: string,
  bgColor: string,
  accentColor: string,
  textColor = "#ffffff"
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 140;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, 512, 140);
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 0, 14, 140);
    ctx.textAlign = "center";
    ctx.fillStyle = textColor;
    ctx.font = 'bold 46px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(title.slice(0, 10), 262, 72);
    ctx.fillStyle = accentColor;
    ctx.font = 'bold 22px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(subtitle.slice(0, 22), 262, 112);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function WelcomeBannerSign3D({
  x,
  z,
  text,
}: {
  x: number;
  z: number;
  text: string;
}) {
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);
  const trimmed = text.trim();

  useEffect(() => {
    if (!trimmed) {
      setTexture(null);
      return;
    }
    const tex = buildWelcomeBannerTexture(trimmed);
    setTexture(tex);
    return () => tex.dispose();
  }, [trimmed]);

  if (!trimmed || !texture) return null;

  return (
    <group position={[x, 4.18, z + 0.19]}>
      <mesh castShadow>
        <boxGeometry args={[11.6, 0.72, 0.1]} />
        <meshStandardMaterial color="#0f172a" roughness={0.35} />
      </mesh>
      <mesh position={[0, 0, 0.056]}>
        <planeGeometry args={[11.4, 0.64]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  );
}

function CompanyPosterWall3D({
  x,
  z,
  workspaceName,
  posterUrl,
}: {
  x: number;
  z: number;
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
    img.onerror = () => applyFallback();
    img.src = trimmedUrl;

    return () => {
      disposed = true;
      activeTexture?.dispose();
    };
  }, [posterUrl, workspaceName]);

  return (
    <group position={[x, 2.2, z + 0.22]}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[5.4, 2.85, 0.14]} />
        <meshStandardMaterial color="#1e293b" roughness={0.35} metalness={0.3} />
      </mesh>
      <mesh position={[0, 0, 0.075]}>
        <planeGeometry args={[5.14, 2.6]} />
        <meshStandardMaterial color="#ffffff" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0, 0.082]}>
        <planeGeometry args={[4.94, 2.42]} />
        {texture ? (
          <meshBasicMaterial map={texture} toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#e2e8f0" />
        )}
      </mesh>
    </group>
  );
}

function OfficeWhiteboard3D({
  x,
  z,
  whiteboardText,
}: {
  x: number;
  z: number;
  whiteboardText?: string;
}) {
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildWhiteboardTexture(whiteboardText ?? "");
    setTexture(tex);
    return () => tex.dispose();
  }, [whiteboardText]);

  return (
    <group position={[x, 2.2, z + 0.22]}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[5.5, 2.85, 0.12]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.35} metalness={0.6} />
      </mesh>
      <mesh position={[0, 0, 0.068]}>
        <planeGeometry args={[5.24, 2.62]} />
        {texture ? (
          <meshBasicMaterial map={texture} toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#ffffff" />
        )}
      </mesh>
      <mesh position={[0, -1.45, 0.16]} castShadow>
        <boxGeometry args={[5.3, 0.08, 0.24]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.4} metalness={0.5} />
      </mesh>
      <mesh position={[-1.9, -1.36, 0.17]} castShadow>
        <boxGeometry args={[0.45, 0.11, 0.14]} />
        <meshStandardMaterial color="#1e3a8a" roughness={0.7} />
      </mesh>
      {[
        { mx: -0.95, color: "#ef4444" },
        { mx: -0.42, color: "#2563eb" },
        { mx: 0.11, color: "#0f172a" },
      ].map((pen) => (
        <mesh
          key={pen.color}
          position={[pen.mx, -1.38, 0.17]}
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

/**
 * 3D Desk Nameplate placed cleanly on each desk.
 */
function DeskNameplate3D({
  name,
  seatId,
  variant,
  posX,
  posZ,
}: {
  name: string | null;
  seatId: string | null;
  variant: "owner" | "manager" | "employee";
  posX: number;
  posZ: number;
}) {
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildDeskNameplateTexture(name, seatId, variant);
    setTexture(tex);
    return () => tex.dispose();
  }, [name, seatId, variant]);

  return (
    <group position={[posX, 0.85, posZ]} rotation={[-0.32, 0, 0]}>
      <mesh castShadow>
        <boxGeometry args={[0.58, 0.16, 0.04]} />
        <meshStandardMaterial
          color={variant === "owner" ? "#b45309" : "#334155"}
          metalness={0.55}
          roughness={0.35}
        />
      </mesh>
      <mesh position={[0, 0, 0.022]}>
        <planeGeometry args={[0.54, 0.135]} />
        {texture ? (
          <meshBasicMaterial map={texture} toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#1e293b" />
        )}
      </mesh>
    </group>
  );
}

/**
 * Translucent glowing indicator frame rendered STRICTLY ONLY around the logged-in user's own desk.
 */
function PersonalSeatAura3D({
  width,
  depth,
}: {
  width: number;
  depth: number;
}) {
  const boxRef = useRef<THREE.Mesh | null>(null);

  useFrame(({ clock }) => {
    if (!boxRef.current) return;
    const mat = boxRef.current.material as THREE.MeshStandardMaterial;
    mat.opacity = 0.13 + Math.sin(clock.getElapsedTime() * 2.4) * 0.045;
  });

  const padW = width + 0.45;
  const padD = depth + 0.85;

  return (
    <group>
      <mesh ref={boxRef} position={[0, 0.85, 0.15]}>
        <boxGeometry args={[padW, 1.7, padD]} />
        <meshStandardMaterial
          color="#38bdf8"
          emissive="#0284c7"
          emissiveIntensity={0.45}
          transparent
          opacity={0.14}
          depthWrite={false}
        />
      </mesh>
      <mesh position={[0, 0.035, 0.15]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[padW, padD]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.22} />
      </mesh>
    </group>
  );
}

/**
 * Dynamic Desk Unit supporting Face-to-Face Paired Employee Desks and 2x Perpendicular Manager Desks,
 * styled dynamically by `deskTheme`, with slim non-clipping rear monitor stand & 3D desk nameplate.
 */
function DeskUnit3D({
  desk,
  deskTheme,
  isMine,
  hideHtmlOverlays,
  onClickDesk,
}: {
  desk: DynamicDeskPlacement;
  deskTheme?: DeskTheme;
  isMine: boolean;
  hideHtmlOverlays: boolean;
  onClickDesk: (member: WorkspaceMember) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const occupant = desk.member;
  const hasSticky = Boolean(occupant?.sticky_note?.trim());
  const palette = getDeskPalette(deskTheme);

  const tabletopColor = hovered
    ? "#a5b4fc"
    : isMine
    ? "#dbeafe"
    : desk.variant === "owner"
    ? palette.ownerHex
    : desk.variant === "manager"
    ? palette.managerHex
    : occupant
    ? palette.occupiedHex
    : palette.emptyHex;

  const halfW = desk.width / 2 - 0.1;
  const halfD = desk.depth / 2 - 0.1;

  // Manager desk faces South (+Z): seated behind at -Z facing +Z.
  // Employee desks sit in back-to-back pairs: local -Z is the center spine (monitor back),
  // local +Z is the employee side (screen faces +Z toward employee, chair faces -Z toward spine)!
  const isFacingFront = desk.variant === "owner" || desk.variant === "manager";
  const monitorZ = isFacingFront ? 0.16 : -0.24;
  const monitorRotY = isFacingFront ? Math.PI : 0;
  const keyboardZ = isFacingFront ? -0.18 : 0.14;
  const nameplateX = isFacingFront ? -0.95 : -0.56;
  const nameplateZ = isFacingFront
    ? desk.depth / 2 - 0.14
    : desk.depth / 2 - 0.16;

  return (
    <group>
      {/* Rotated Desk Assembly */}
      <group
        position={desk.deskPos}
        rotation={[0, desk.rotationY, 0]}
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
        {/* ONLY current user's own seat renders the translucent highlight aura */}
        {isMine && <PersonalSeatAura3D width={desk.width} depth={desk.depth} />}

        {/* Tabletop */}
        <mesh position={[0, 0.76, 0]} castShadow receiveShadow>
          <boxGeometry args={[desk.width, 0.08, desk.depth]} />
          <meshStandardMaterial color={tabletopColor} roughness={0.48} />
        </mesh>

        {/* Modesty Front Panel for Manager Desks */}
        {(desk.variant === "owner" || desk.variant === "manager") && (
          <mesh position={[0, 0.42, desk.depth / 2 - 0.08]} castShadow>
            <boxGeometry args={[desk.width - 0.18, 0.62, 0.05]} />
            <meshStandardMaterial color={palette.modestyHex} roughness={0.55} />
          </mesh>
        )}

        {/* Sleek Low Acoustic Spine Divider on Back Edge of Paired Employee Desks */}
        {desk.variant === "employee" && (
          <mesh position={[0, 0.91, -desk.depth / 2 + 0.025]} castShadow>
            <boxGeometry args={[desk.width - 0.08, 0.22, 0.035]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.65} />
          </mesh>
        )}

        {/* Legs */}
        {[
          [-halfW, 0.38, -halfD],
          [halfW, 0.38, -halfD],
          [-halfW, 0.38, halfD],
          [halfW, 0.38, halfD],
        ].map(([lx, ly, lz], i) => (
          <mesh key={i} position={[lx, ly, lz]} castShadow>
            <boxGeometry args={[0.07, 0.76, 0.07]} />
            <meshStandardMaterial color={palette.legHex} roughness={0.55} />
          </mesh>
        ))}

        {/* Slim Non-Clipping Rear Monitor Assembly */}
        <group position={[0.16, 0, monitorZ]} rotation={[0, monitorRotY, 0]}>
          <mesh position={[0, 0.81, -0.05]} castShadow receiveShadow>
            <boxGeometry args={[0.32, 0.02, 0.16]} />
            <meshStandardMaterial
              color="#475569"
              roughness={0.45}
              metalness={0.35}
            />
          </mesh>
          <mesh position={[0, 0.96, -0.045]} castShadow>
            <boxGeometry args={[0.07, 0.3, 0.025]} />
            <meshStandardMaterial
              color="#334155"
              roughness={0.45}
              metalness={0.35}
            />
          </mesh>
          <mesh position={[0, 1.1, -0.032]}>
            <boxGeometry args={[0.14, 0.12, 0.018]} />
            <meshStandardMaterial color="#334155" roughness={0.5} />
          </mesh>
          <mesh position={[0, 1.15, 0]} castShadow>
            <boxGeometry args={[0.92, 0.5, 0.05]} />
            <meshStandardMaterial color="#1e293b" />
          </mesh>
          <mesh position={[0, 1.15, 0.027]}>
            <planeGeometry args={[0.84, 0.42]} />
            <meshStandardMaterial
              color={occupant ? (isMine ? "#38bdf8" : "#6366f1") : "#cbd5e1"}
              emissive={
                occupant ? (isMine ? "#0284c7" : "#4338ca") : "#000000"
              }
              emissiveIntensity={occupant ? 0.35 : 0}
            />
          </mesh>
          {hasSticky && (
            <mesh position={[0.38, 1.24, 0.036]} rotation={[0, 0, -0.08]}>
              <boxGeometry args={[0.16, 0.16, 0.018]} />
              <meshStandardMaterial
                color="#fde047"
                emissive="#facc15"
                emissiveIntensity={0.2}
              />
            </mesh>
          )}
        </group>

        {/* Keyboard */}
        <mesh position={[0.16, 0.81, keyboardZ]} castShadow>
          <boxGeometry args={[0.52, 0.025, 0.18]} />
          <meshStandardMaterial color="#475569" />
        </mesh>

        {/* 3D Desk Nameplate (CanvasTexture showing Employee Name or "空位") */}
        <DeskNameplate3D
          name={occupant?.display_name ?? null}
          seatId={desk.seatId}
          variant={desk.variant}
          posX={nameplateX}
          posZ={nameplateZ}
        />

        {/* Hover-only tooltip (low zIndexRange, hidden when Modal open) */}
        {hovered && !hideHtmlOverlays && (
          <Html
            position={[0, 1.72, 0]}
            center
            distanceFactor={16}
            zIndexRange={[10, 0]}
            style={{ pointerEvents: "none" }}
          >
            <div className="rounded-lg border border-slate-700/80 bg-slate-950/90 px-2.5 py-0.5 text-[10px] whitespace-nowrap text-slate-200 shadow-lg">
              {desk.seatId || desk.department}
              {occupant ? ` · ${occupant.display_name}` : " · 空位"}
            </div>
          </Html>
        )}
      </group>

      {/* Office Chair positioned at chairPos (backrest on outer side -> employees face each other!) */}
      <group
        position={desk.chairPos}
        rotation={[
          0,
          isFacingFront ? desk.rotationY + Math.PI : desk.rotationY,
          0,
        ]}
      >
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
        <mesh position={[0, 0.78, 0.26]} castShadow>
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

/**
 * Department Floor Zone Band + Embedded Floor Plaque (no floating HTML overlap).
 */
function DepartmentZoneBand3D({ band }: { band: DepartmentBand }) {
  const [plaqueTex, setPlaqueTex] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildSignPlaqueTexture(
      band.name,
      "DEPARTMENT ZONE",
      "#1e293b",
      "#6366f1"
    );
    setPlaqueTex(tex);
    return () => tex.dispose();
  }, [band.name]);

  const width = band.maxX - band.minX;
  const depth = band.maxZ - band.minZ;
  const centerZ = (band.minZ + band.maxZ) / 2;

  return (
    <group>
      <mesh
        position={[band.centerX, 0.015, centerZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial
          color="#dce6f4"
          roughness={0.92}
          transparent
          opacity={0.55}
        />
      </mesh>
      <mesh
        position={[band.centerX, 0.022, band.minZ + 0.35]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <planeGeometry args={[2.1, 0.56]} />
        {plaqueTex ? (
          <meshBasicMaterial map={plaqueTex} toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#1e293b" />
        )}
      </mesh>
    </group>
  );
}

/**
 * North-Left Architectural 3D Owner Office Door (Walnut & Brushed Gold).
 */
function OwnerOfficeDoor3D({
  door,
  isOwner,
  hideHtmlOverlays,
  onClickDoor,
}: {
  door: WallDoorAnchor;
  isOwner: boolean;
  hideHtmlOverlays: boolean;
  onClickDoor: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [signTex, setSignTex] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildSignPlaqueTexture(
      "老闆辦公室大門",
      isOwner ? "OWNER SUITE · 點擊進入裝潢與辦公" : "OWNER SUITE · 僅限老闆進入",
      "#1c1917",
      "#f59e0b"
    );
    setSignTex(tex);
    return () => tex.dispose();
  }, [isOwner]);

  return (
    <group
      position={door.pos}
      rotation={[0, door.rotationY, 0]}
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
        onClickDoor();
      }}
    >
      {/* Executive Gold-Tinted Welcome Mat */}
      <mesh position={[0, 0.025, 0.85]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[2.6, 1.3]} />
        <meshStandardMaterial
          color={hovered ? "#fbbf24" : "#d97706"}
          transparent
          opacity={hovered ? 0.35 : 0.2}
        />
      </mesh>

      {/* Architectural Dark Walnut Frame */}
      <mesh position={[-1.25, 1.4, 0]} castShadow>
        <boxGeometry args={[0.16, 2.8, 0.24]} />
        <meshStandardMaterial color="#292524" metalness={0.3} roughness={0.4} />
      </mesh>
      <mesh position={[1.25, 1.4, 0]} castShadow>
        <boxGeometry args={[0.16, 2.8, 0.24]} />
        <meshStandardMaterial color="#292524" metalness={0.3} roughness={0.4} />
      </mesh>
      <mesh position={[0, 2.8, 0]} castShadow>
        <boxGeometry args={[2.68, 0.18, 0.26]} />
        <meshStandardMaterial color="#292524" metalness={0.3} roughness={0.4} />
      </mesh>

      {/* Twin Executive Walnut Door Leaves */}
      <mesh position={[-0.58, 1.38, 0]} castShadow>
        <boxGeometry args={[1.12, 2.68, 0.1]} />
        <meshStandardMaterial
          color={hovered ? "#573b26" : "#442c1c"}
          roughness={0.38}
        />
      </mesh>
      <mesh position={[0.58, 1.38, 0]} castShadow>
        <boxGeometry args={[1.12, 2.68, 0.1]} />
        <meshStandardMaterial
          color={hovered ? "#573b26" : "#442c1c"}
          roughness={0.38}
        />
      </mesh>

      {/* Frosted Champagne-Gold Glass Panes */}
      <mesh position={[-0.58, 1.55, 0.055]}>
        <planeGeometry args={[0.76, 1.6]} />
        <meshStandardMaterial
          color="#fde68a"
          emissive="#d97706"
          emissiveIntensity={hovered ? 0.38 : 0.18}
          transparent
          opacity={0.72}
        />
      </mesh>
      <mesh position={[0.58, 1.55, 0.055]}>
        <planeGeometry args={[0.76, 1.6]} />
        <meshStandardMaterial
          color="#fde68a"
          emissive="#d97706"
          emissiveIntensity={hovered ? 0.38 : 0.18}
          transparent
          opacity={0.72}
        />
      </mesh>

      {/* Brushed Gold Handles */}
      <mesh position={[-0.12, 1.25, 0.09]}>
        <boxGeometry args={[0.048, 0.48, 0.06]} />
        <meshStandardMaterial color="#fbbf24" metalness={0.9} roughness={0.18} />
      </mesh>
      <mesh position={[0.12, 1.25, 0.09]}>
        <boxGeometry args={[0.048, 0.48, 0.06]} />
        <meshStandardMaterial color="#fbbf24" metalness={0.9} roughness={0.18} />
      </mesh>

      {/* Overhead Door Signboard */}
      <mesh position={[0, 3.25, 0.06]} castShadow>
        <boxGeometry args={[2.55, 0.72, 0.08]} />
        <meshStandardMaterial color="#1c1917" />
      </mesh>
      <mesh position={[0, 3.25, 0.11]}>
        <planeGeometry args={[2.46, 0.65]} />
        {signTex ? (
          <meshBasicMaterial map={signTex} toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#1c1917" />
        )}
      </mesh>

      {hovered && !hideHtmlOverlays && (
        <Html
          position={[0, 3.9, 0.2]}
          center
          distanceFactor={16}
          zIndexRange={[10, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="rounded-lg border border-amber-400/60 bg-slate-950/92 px-2.5 py-1 text-[10px] font-semibold whitespace-nowrap text-amber-300 shadow-lg">
            {isOwner ? "點擊進入老闆專屬辦公室" : "老闆專屬辦公室（僅限老闆進入）"}
          </div>
        </Html>
      )}
    </group>
  );
}

/**
 * North-Right Prominent 3D Meeting Room Door (click or walk near to open Lobby Modal).
 */
function MeetingRoomDoor3D({
  door,
  activeMeetingCount,
  hideHtmlOverlays,
  onClickDoor,
}: {
  door: WallDoorAnchor;
  activeMeetingCount: number;
  hideHtmlOverlays: boolean;
  onClickDoor: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [signTex, setSignTex] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildSignPlaqueTexture(
      "會議室大門",
      activeMeetingCount > 0
        ? `${activeMeetingCount} 間會議進行中 · 點擊進入`
        : "點擊或走近建立會議室",
      "#0f172a",
      "#06b6d4"
    );
    setSignTex(tex);
    return () => tex.dispose();
  }, [activeMeetingCount]);

  return (
    <group
      position={door.pos}
      rotation={[0, door.rotationY, 0]}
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
        onClickDoor();
      }}
    >
      {/* Welcome Floor Mat */}
      <mesh position={[0, 0.025, 0.85]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[2.6, 1.3]} />
        <meshStandardMaterial
          color={hovered ? "#38bdf8" : "#0ea5e9"}
          transparent
          opacity={hovered ? 0.35 : 0.2}
        />
      </mesh>

      {/* Architectural Door Frame */}
      <mesh position={[-1.25, 1.4, 0]} castShadow>
        <boxGeometry args={[0.16, 2.8, 0.24]} />
        <meshStandardMaterial color="#1e293b" metalness={0.4} roughness={0.4} />
      </mesh>
      <mesh position={[1.25, 1.4, 0]} castShadow>
        <boxGeometry args={[0.16, 2.8, 0.24]} />
        <meshStandardMaterial color="#1e293b" metalness={0.4} roughness={0.4} />
      </mesh>
      <mesh position={[0, 2.8, 0]} castShadow>
        <boxGeometry args={[2.68, 0.18, 0.26]} />
        <meshStandardMaterial color="#1e293b" metalness={0.4} roughness={0.4} />
      </mesh>

      {/* Twin Door Leaves */}
      <mesh position={[-0.58, 1.38, 0]} castShadow>
        <boxGeometry args={[1.12, 2.68, 0.1]} />
        <meshStandardMaterial
          color={hovered ? "#334155" : "#1e293b"}
          roughness={0.4}
        />
      </mesh>
      <mesh position={[0.58, 1.38, 0]} castShadow>
        <boxGeometry args={[1.12, 2.68, 0.1]} />
        <meshStandardMaterial
          color={hovered ? "#334155" : "#1e293b"}
          roughness={0.4}
        />
      </mesh>

      {/* Frosted Sky-Blue Glass Panes */}
      <mesh position={[-0.58, 1.55, 0.055]}>
        <planeGeometry args={[0.78, 1.65]} />
        <meshStandardMaterial
          color="#7dd3fc"
          emissive="#0284c7"
          emissiveIntensity={activeMeetingCount > 0 ? 0.35 : 0.16}
          transparent
          opacity={0.75}
        />
      </mesh>
      <mesh position={[0.58, 1.55, 0.055]}>
        <planeGeometry args={[0.78, 1.65]} />
        <meshStandardMaterial
          color="#7dd3fc"
          emissive="#0284c7"
          emissiveIntensity={activeMeetingCount > 0 ? 0.35 : 0.16}
          transparent
          opacity={0.75}
        />
      </mesh>

      {/* Stainless Steel Handles */}
      <mesh position={[-0.12, 1.25, 0.09]}>
        <boxGeometry args={[0.045, 0.45, 0.06]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.85} roughness={0.2} />
      </mesh>
      <mesh position={[0.12, 1.25, 0.09]}>
        <boxGeometry args={[0.045, 0.45, 0.06]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.85} roughness={0.2} />
      </mesh>

      {/* Glowing Overhead Door Signboard */}
      <mesh position={[0, 3.25, 0.06]} castShadow>
        <boxGeometry args={[2.55, 0.72, 0.08]} />
        <meshStandardMaterial color="#0f172a" />
      </mesh>
      <mesh position={[0, 3.25, 0.11]}>
        <planeGeometry args={[2.46, 0.65]} />
        {signTex ? (
          <meshBasicMaterial map={signTex} toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#0f172a" />
        )}
      </mesh>

      {hovered && !hideHtmlOverlays && (
        <Html
          position={[0, 3.9, 0.2]}
          center
          distanceFactor={16}
          zIndexRange={[10, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="rounded-lg border border-cyan-400/50 bg-slate-950/90 px-2.5 py-1 text-[10px] font-semibold whitespace-nowrap text-cyan-200 shadow-lg">
            點擊開啟會議室大廳
          </div>
        </Html>
      )}
    </group>
  );
}

function OfficeWorld({
  layout,
  workspaceName,
  posterUrl,
  whiteboardText,
  welcomeBanner = "",
  floorStyle = "light_tile",
  wallColor = "pure_white",
  deskTheme = "natural_oak",
  activeMeetingCount,
  currentMember,
  myOutfitColor,
  activeMembers,
  myPosition,
  teleportSeq,
  peers,
  hideHtmlOverlays,
  onMovePosition,
  onClickDesk,
  onClickColleague,
  onTriggerOwnerDoor,
  onTriggerMeetingDoor,
}: OfficeScene3DProps) {
  const myPosRef = useRef<[number, number]>(myPosition);
  const targetPosRef = useRef<[number, number] | null>(null);
  const [clickMarker, setClickMarker] = useState<[number, number] | null>(null);
  const keysRef = useRef<Set<string>>(new Set());
  const lastBroadcastPosRef = useRef<[number, number]>(myPosition);
  const meetingDoorArmedRef = useRef(true);
  const ownerDoorArmedRef = useRef(true);

  const wallPalette = useMemo(() => getWallPalette(wallColor), [wallColor]);
  const [floorTex, setFloorTex] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildFloorTexture(
      floorStyle,
      Math.max(8, Math.round(layout.floor.width / 2.2)),
      Math.max(8, Math.round(layout.floor.depth / 2.2))
    );
    setFloorTex(tex);
    return () => tex.dispose();
  }, [floorStyle, layout.floor.depth, layout.floor.width]);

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
    const speed = 5.6;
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
      [x, z] = clampDynamicPosition(layout, x, z);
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
        [x, z] = clampDynamicPosition(layout, x, z);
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

      // Check proximity to North-Left Owner Office Door (with hysteresis)
      const [oxDoor, ozDoor] = layout.ownerDoor.triggerPos;
      const distToOwnerDoor = Math.hypot(x - oxDoor, z - ozDoor);
      if (
        distToOwnerDoor < 1.8 &&
        ownerDoorArmedRef.current &&
        !hideHtmlOverlays
      ) {
        ownerDoorArmedRef.current = false;
        targetPosRef.current = null;
        setClickMarker(null);
        onTriggerOwnerDoor();
      } else if (distToOwnerDoor > 2.75) {
        ownerDoorArmedRef.current = true;
      }

      // Check proximity to North-Right Meeting Room Door (with hysteresis)
      const [mxDoor, mzDoor] = layout.meetingDoor.triggerPos;
      const distToMeetingDoor = Math.hypot(x - mxDoor, z - mzDoor);
      if (
        distToMeetingDoor < 1.8 &&
        meetingDoorArmedRef.current &&
        !hideHtmlOverlays
      ) {
        meetingDoorArmedRef.current = false;
        targetPosRef.current = null;
        setClickMarker(null);
        onTriggerMeetingDoor();
      } else if (distToMeetingDoor > 2.75) {
        meetingDoorArmedRef.current = true;
      }
    }
  });

  const memberById = useMemo(() => {
    const map = new Map<string, WorkspaceMember>();
    activeMembers.forEach((m) => map.set(m.id, m));
    return map;
  }, [activeMembers]);

  // Only show colleagues currently on the main office floor (NOT inside a meeting room or Owner Suite)
  const otherMainOfficePeers = useMemo(
    () =>
      Object.values(peers).filter(
        (p) =>
          p.memberId !== currentMember.id &&
          !p.activeMeetingRoomId &&
          p.zone !== "owner_office"
      ),
    [currentMember.id, peers]
  );

  const myPeer = peers[currentMember.id];

  function handleFloorClick(e: ThreeEvent<MouseEvent>) {
    e.stopPropagation();
    const clamped = clampDynamicPosition(layout, e.point.x, e.point.z);
    targetPosRef.current = clamped;
    setClickMarker(clamped);
  }

  const { floor, lounge, northWall } = layout;
  const loungeCenterX = (lounge.minX + lounge.maxX) / 2;
  const loungeCenterZ = (lounge.minZ + lounge.maxZ) / 2;
  const loungeW = lounge.maxX - lounge.minX;
  const loungeD = lounge.maxZ - lounge.minZ;

  return (
    <>
      <color attach="background" args={[wallPalette.bgHex]} />
      <hemisphereLight args={["#ffffff", "#dbe3ee", 0.95]} />
      <ambientLight intensity={0.42} />
      <directionalLight
        position={[floor.centerX + 14, 24, floor.centerZ + 16]}
        intensity={1.1}
        castShadow
        shadow-bias={-0.0004}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-26}
        shadow-camera-right={26}
        shadow-camera-top={26}
        shadow-camera-bottom={-26}
      />
      <directionalLight
        position={[floor.centerX - 12, 12, floor.centerZ - 10]}
        intensity={0.32}
        color="#e0e7ff"
      />

      {/* Dynamic Architectural Floor with Customizable Material (Tile / Wood / Marble) */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[floor.centerX, 0, floor.centerZ]}
        receiveShadow
        onClick={handleFloorClick}
      >
        <planeGeometry args={[floor.width, floor.depth]} />
        {floorTex ? (
          <meshStandardMaterial map={floorTex} roughness={0.84} />
        ) : (
          <meshStandardMaterial color="#eef2f7" roughness={0.88} />
        )}
      </mesh>

      {/* Dynamic Perimeter Walls colored by customizable wall_color */}
      {/* North Feature Wall (hosts all 4 aligned elements + optional Welcome Banner) */}
      <mesh position={[floor.centerX, 2.38, floor.minZ - 0.14]} receiveShadow>
        <boxGeometry args={[floor.width + 0.56, 4.76, 0.28]} />
        <meshStandardMaterial color={wallPalette.mainHex} roughness={0.85} />
      </mesh>
      <mesh position={[floor.centerX, 0.14, floor.minZ + 0.02]}>
        <boxGeometry args={[floor.width, 0.28, 0.06]} />
        <meshStandardMaterial color={wallPalette.trimHex} roughness={0.6} />
      </mesh>
      {/* West Wall */}
      <mesh position={[floor.minX - 0.14, 0.95, floor.centerZ]} receiveShadow>
        <boxGeometry args={[0.28, 1.9, floor.depth]} />
        <meshStandardMaterial color={wallPalette.sideHex} roughness={0.85} />
      </mesh>
      {/* East Wall */}
      <mesh position={[floor.maxX + 0.14, 0.95, floor.centerZ]} receiveShadow>
        <boxGeometry args={[0.28, 1.9, floor.depth]} />
        <meshStandardMaterial color={wallPalette.sideHex} roughness={0.85} />
      </mesh>

      {/* Optional Lobby Welcome Banner centered high on North Wall */}
      <WelcomeBannerSign3D
        x={floor.centerX}
        z={northWall.z}
        text={welcomeBanner}
      />

      {/* Unified 4-Element North Wall (Strictly Left-to-Right):
          1. Owner Office Door  |  2. Company Poster  |  3. Whiteboard  |  4. Meeting Room Door */}
      <OwnerOfficeDoor3D
        door={layout.ownerDoor}
        isOwner={currentMember.role === "owner"}
        hideHtmlOverlays={hideHtmlOverlays}
        onClickDoor={onTriggerOwnerDoor}
      />

      <CompanyPosterWall3D
        x={northWall.posterX}
        z={northWall.z}
        workspaceName={workspaceName}
        posterUrl={posterUrl}
      />

      <OfficeWhiteboard3D
        x={northWall.whiteboardX}
        z={northWall.z}
        whiteboardText={whiteboardText}
      />

      <MeetingRoomDoor3D
        door={layout.meetingDoor}
        activeMeetingCount={activeMeetingCount}
        hideHtmlOverlays={hideHtmlOverlays}
        onClickDoor={onTriggerMeetingDoor}
      />

      {/* Department Floor Zone Bands */}
      {layout.departments.map((band) => (
        <DepartmentZoneBand3D key={band.name} band={band} />
      ))}

      {/* Dynamic Desks (2x Perpendicular Manager Desk + Face-to-Face Paired Employee Desks) */}
      {layout.desks.map((desk) => (
        <DeskUnit3D
          key={desk.key}
          desk={desk}
          deskTheme={deskTheme}
          isMine={desk.member?.id === currentMember.id}
          hideHtmlOverlays={hideHtmlOverlays}
          onClickDesk={onClickDesk}
        />
      ))}

      {/* Dynamic Shared Lounge Buffer Area (South of Departments) */}
      <group>
        <mesh
          position={[loungeCenterX, 0.02, loungeCenterZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
        >
          <planeGeometry args={[loungeW, loungeD]} />
          <meshStandardMaterial
            color="#d8efe8"
            roughness={0.9}
            transparent
            opacity={0.78}
          />
        </mesh>

        {/* Lounge Sofa */}
        <mesh
          position={[lounge.minX + 2.6, 0.35, lounge.maxZ - 1.2]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[3.4, 0.55, 1.0]} />
          <meshStandardMaterial color="#0f766e" roughness={0.75} />
        </mesh>
        <mesh
          position={[lounge.minX + 2.6, 0.72, lounge.maxZ - 0.8]}
          castShadow
        >
          <boxGeometry args={[3.4, 0.5, 0.22]} />
          <meshStandardMaterial color="#115e59" roughness={0.75} />
        </mesh>

        {/* Cafe Round Tables */}
        {[loungeCenterX - 1.2, loungeCenterX + 2.4].map((tx, idx) => (
          <group key={idx} position={[tx, 0, loungeCenterZ]}>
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

        {/* Marble & Oak Coffee Bar */}
        <mesh
          position={[lounge.maxX - 1.8, 0.5, lounge.maxZ - 1.3]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[2.2, 0.96, 0.9]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.45} />
        </mesh>
        <mesh
          position={[lounge.maxX - 1.8, 1.01, lounge.maxZ - 1.3]}
          castShadow
        >
          <boxGeometry args={[2.26, 0.08, 0.96]} />
          <meshStandardMaterial color="#c89f72" roughness={0.5} />
        </mesh>

        {/* Potted Plants */}
        {[
          [lounge.minX + 0.65, lounge.maxZ - 0.75],
          [lounge.maxX - 0.65, lounge.minZ + 0.75],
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
      <AvatarMesh3D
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

      {/* Online Main-Office Colleagues 3-Tier Avatars */}
      {otherMainOfficePeers.map((peer) => {
        const mem = memberById.get(peer.memberId);
        return (
          <AvatarMesh3D
            key={peer.memberId}
            x={peer.x}
            z={peer.z}
            displayName={peer.displayName}
            role={mem?.role ?? peer.role}
            jobTitle={mem?.job_title || peer.jobTitle}
            outfitColor={
              peer.outfitColor ||
              mem?.outfit_color ||
              peer.avatarColor ||
              "#3b82f6"
            }
            statusNote={peer.statusNote}
            isDnd={peer.isDnd}
            isSelf={false}
            hideHtmlOverlays={hideHtmlOverlays}
            onClick={mem ? () => onClickColleague(mem) : undefined}
          />
        );
      })}

      {/* Isometric Orbit Camera centered on dynamic floor */}
      <OrbitControls
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI / 2.25}
        minPolarAngle={0.35}
        minDistance={8}
        maxDistance={46}
        target={[floor.centerX, 0, floor.centerZ - 1]}
      />
    </>
  );
}

export function OfficeScene3D(props: OfficeScene3DProps) {
  const { floor } = props.layout;
  return (
    <div className="relative z-0 h-full w-full isolate">
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{
          position: [floor.centerX, 18.5, floor.centerZ + 20],
          fov: 42,
        }}
      >
        <OfficeWorld {...props} />
      </Canvas>
    </div>
  );
}
