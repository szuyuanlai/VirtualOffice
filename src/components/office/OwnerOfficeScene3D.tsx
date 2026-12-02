"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, ThreeEvent, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  DEFAULT_ROOM_THEMES,
  deriveDeskPaletteFromHex,
  deriveWallPaletteFromHex,
} from "@/lib/office-theme";
import { AvatarMesh3D } from "./AvatarMesh3D";
import { CustomFloorMesh, StudioEnvironment } from "./StudioEnvironment";
import type {
  DeskTheme,
  FloorStyle,
  RoomColorSet,
  WallColor,
  WorkspaceMember,
} from "@/types/database";

export interface OwnerOfficeScene3DProps {
  workspaceName: string;
  posterUrl?: string | null;
  welcomeBanner?: string;
  roomTheme?: RoomColorSet;
  floorStyle?: FloorStyle;
  wallColor?: WallColor;
  deskTheme?: DeskTheme;
  currentMember: WorkspaceMember;
  myOutfitColor: string;
  myCustomModelUrl?: string | null;
  myIdleAnimName?: string | null;
  myMoveAnimName?: string | null;
  myModelYOffset?: number | null;
  statusNote: string;
  isDnd: boolean;
  hideHtmlOverlays: boolean;
  onClickExecutiveDesk: () => void;
  onOpenCustomization: () => void;
  onExitOwnerOffice: () => void;
}

const SUITE_W = 15.6;
const SUITE_D = 13.4;
const EXIT_DOOR_POS: [number, number, number] = [-SUITE_W / 2 + 0.16, 0, 1.0];
const EXIT_TRIGGER_POS: [number, number] = [-SUITE_W / 2 + 0.85, 1.0];

function buildExecutivePosterTexture(
  workspaceName: string,
  welcomeBanner?: string
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 520;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 1024, 520);
    grad.addColorStop(0, "#1c1917");
    grad.addColorStop(0.5, "#292524");
    grad.addColorStop(1, "#451a03");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 520);

    ctx.strokeStyle = "rgba(251, 191, 36, 0.55)";
    ctx.lineWidth = 6;
    ctx.strokeRect(28, 28, 968, 464);

    ctx.textAlign = "center";
    ctx.fillStyle = "#fbbf24";
    ctx.font = 'bold 26px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText("EXECUTIVE PRIVATE SUITE", 512, 145);

    ctx.fillStyle = "#ffffff";
    ctx.font = 'bold 64px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText((workspaceName || "VirtualOffice").slice(0, 14), 512, 255);

    ctx.fillStyle = "#fde68a";
    ctx.font = '28px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(
      (welcomeBanner?.trim() || "老闆專屬獨立辦公室 · 全空間即時客製化").slice(
        0,
        28
      ),
      512,
      345
    );
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function buildSignTexture(
  title: string,
  subtitle: string
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 140;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#1c1917";
    ctx.fillRect(0, 0, 512, 140);
    ctx.fillStyle = "#f59e0b";
    ctx.fillRect(0, 0, 14, 140);
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.font = 'bold 46px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(title, 262, 72);
    ctx.fillStyle = "#fbbf24";
    ctx.font = 'bold 22px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(subtitle, 262, 112);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function OwnerFeaturePoster({
  workspaceName,
  posterUrl,
  welcomeBanner,
}: {
  workspaceName: string;
  posterUrl?: string | null;
  welcomeBanner?: string;
}) {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    let disposed = false;
    let activeTex: THREE.Texture | null = null;
    const applyFallback = () => {
      if (disposed) return;
      const fallback = buildExecutivePosterTexture(
        workspaceName,
        welcomeBanner
      );
      activeTex = fallback;
      setTexture(fallback);
    };

    const trimmed = posterUrl?.trim();
    if (!trimmed) {
      applyFallback();
      return () => {
        disposed = true;
        activeTex?.dispose();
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
      activeTex = tex;
      setTexture(tex);
    };
    img.onerror = () => applyFallback();
    img.src = trimmed;

    return () => {
      disposed = true;
      activeTex?.dispose();
    };
  }, [posterUrl, welcomeBanner, workspaceName]);

  return (
    <group position={[0, 2.45, -SUITE_D / 2 + 0.22]}>
      {/* Brushed Gold Executive Frame */}
      <mesh castShadow>
        <boxGeometry args={[6.2, 3.2, 0.14]} />
        <meshStandardMaterial color="#b45309" metalness={0.6} roughness={0.3} />
      </mesh>
      <mesh position={[0, 0, 0.08]}>
        <planeGeometry args={[5.85, 2.88]} />
        {texture ? (
          <meshBasicMaterial map={texture} toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#1c1917" />
        )}
      </mesh>
    </group>
  );
}

function OwnerExitDoor3D({
  hideHtmlOverlays,
  onExit,
}: {
  hideHtmlOverlays: boolean;
  onExit: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [signTex, setSignTex] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildSignTexture("返回主辦公室", "EXIT · 點擊或走近離開");
    setSignTex(tex);
    return () => tex.dispose();
  }, []);

  const handleDoorOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHovered(true);
    document.body.style.cursor = "pointer";
  };
  const handleDoorOut = () => {
    setHovered(false);
    document.body.style.cursor = "auto";
  };
  const handleDoorClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onExit();
  };

  return (
    <group position={EXIT_DOOR_POS} rotation={[0, Math.PI / 2, 0]}>
      {/* Exit floor mat (non-clickable — walking onto mat triggers exit) */}
      <mesh position={[0, 0.025, 0.85]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[2.6, 1.3]} />
        <meshStandardMaterial
          color={hovered ? "#fbbf24" : "#d97706"}
          transparent
          opacity={hovered ? 0.35 : 0.22}
        />
      </mesh>

      {/* Identical Walnut & Gold Frame + Door Leaves (strictly isolated click target) */}
      <group
        onPointerOver={handleDoorOver}
        onPointerOut={handleDoorOut}
        onClick={handleDoorClick}
      >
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

        <mesh position={[-0.58, 1.55, 0.055]}>
          <planeGeometry args={[0.76, 1.6]} />
          <meshStandardMaterial
            color="#fde68a"
            emissive="#d97706"
            emissiveIntensity={hovered ? 0.42 : 0.2}
            transparent
            opacity={0.75}
          />
        </mesh>
        <mesh position={[0.58, 1.55, 0.055]}>
          <planeGeometry args={[0.76, 1.6]} />
          <meshStandardMaterial
            color="#fde68a"
            emissive="#d97706"
            emissiveIntensity={hovered ? 0.42 : 0.2}
            transparent
            opacity={0.75}
          />
        </mesh>

        <mesh position={[-0.12, 1.25, 0.09]}>
          <boxGeometry args={[0.048, 0.48, 0.06]} />
          <meshStandardMaterial color="#fbbf24" metalness={0.9} roughness={0.18} />
        </mesh>
        <mesh position={[0.12, 1.25, 0.09]}>
          <boxGeometry args={[0.048, 0.48, 0.06]} />
          <meshStandardMaterial color="#fbbf24" metalness={0.9} roughness={0.18} />
        </mesh>
      </group>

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
          distanceFactor={15}
          zIndexRange={[10, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="rounded-lg border border-amber-400/60 bg-slate-950/92 px-2.5 py-1 text-[10px] font-semibold whitespace-nowrap text-amber-300 shadow-lg">
            點擊返回主辦公室
          </div>
        </Html>
      )}
    </group>
  );
}

function OwnerOfficeWorld({
  workspaceName,
  posterUrl,
  welcomeBanner,
  roomTheme,
  floorStyle = "warm_wood",
  currentMember,
  myOutfitColor,
  myCustomModelUrl = null,
  myIdleAnimName = null,
  myMoveAnimName = null,
  myModelYOffset = 0,
  statusNote,
  isDnd,
  hideHtmlOverlays,
  onClickExecutiveDesk,
  onOpenCustomization,
  onExitOwnerOffice,
}: OwnerOfficeScene3DProps) {
  const resolvedTheme = roomTheme ?? DEFAULT_ROOM_THEMES.boss;
  const wallPalette = useMemo(
    () => deriveWallPaletteFromHex(resolvedTheme.wall),
    [resolvedTheme.wall]
  );
  const deskPalette = useMemo(
    () => deriveDeskPaletteFromHex(resolvedTheme.desk),
    [resolvedTheme.desk]
  );
  const [deskHovered, setDeskHovered] = useState(false);

  const [avatarPos, setAvatarPos] = useState<[number, number]>([0.4, -2.8]);
  const [ownerIsMoving, setOwnerIsMoving] = useState(false);
  const ownerMovingRef = useRef(false);
  const posRef = useRef<[number, number]>([0.4, -2.8]);
  const targetRef = useRef<[number, number] | null>(null);
  const keysRef = useRef<Set<string>>(new Set());
  const exitArmedRef = useRef(true);
  const [clickMarker, setClickMarker] = useState<[number, number] | null>(null);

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
        targetRef.current = null;
      }
    };
    const handleKeyUp = (e: KeyboardEvent) =>
      keysRef.current.delete(e.key.toLowerCase());
    const handleBlur = () => keysRef.current.clear();

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, []);

  const clampSuitePos = (x: number, z: number): [number, number] => [
    Math.max(-SUITE_W / 2 + 0.9, Math.min(SUITE_W / 2 - 0.9, x)),
    Math.max(-SUITE_D / 2 + 1.1, Math.min(SUITE_D / 2 - 0.9, z)),
  ];

  useFrame((_, delta) => {
    const speed = 5.2;
    let [x, z] = posRef.current;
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
      [x, z] = clampSuitePos(x, z);
      moved = true;
    } else if (targetRef.current) {
      const [tx, tz] = targetRef.current;
      const dx = tx - x;
      const dz = tz - z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 0.12) {
        x = tx;
        z = tz;
        targetRef.current = null;
        setClickMarker(null);
        moved = true;
      } else {
        const step = Math.min(dist, speed * delta);
        x += (dx / dist) * step;
        z += (dz / dist) * step;
        [x, z] = clampSuitePos(x, z);
        moved = true;
      }
    }

    if (moved !== ownerMovingRef.current) {
      ownerMovingRef.current = moved;
      setOwnerIsMoving(moved);
    }

    if (moved) {
      posRef.current = [x, z];
      setAvatarPos([x, z]);

      const distToExit = Math.hypot(
        x - EXIT_TRIGGER_POS[0],
        z - EXIT_TRIGGER_POS[1]
      );
      if (distToExit < 1.05 && exitArmedRef.current && !hideHtmlOverlays) {
        exitArmedRef.current = false;
        targetRef.current = null;
        setClickMarker(null);
        onExitOwnerOffice();
      } else if (distToExit > 2.1) {
        exitArmedRef.current = true;
      }
    }
  });

  function handleFloorClick(e: ThreeEvent<MouseEvent>) {
    e.stopPropagation();
    const clamped = clampSuitePos(e.point.x, e.point.z);
    targetRef.current = clamped;
    setClickMarker(clamped);
  }

  return (
    <>
      {/* Fixed crisp light environment background — intentionally independent of wall color */}
      <color attach="background" args={["#f4f6f9"]} />
      <StudioEnvironment />
      <hemisphereLight args={["#fffbeb", "#cbd5e1", 0.95]} />
      <ambientLight intensity={0.45} />
      <directionalLight
        position={[9, 17, 11]}
        intensity={1.1}
        castShadow
        shadow-bias={-0.0004}
        shadow-mapSize={[2048, 2048]}
      />

      {/* Suite Floor with Customizable Bright PBR Material */}
      <CustomFloorMesh
        floorColor={resolvedTheme.floor}
        floorStyle={floorStyle}
        width={SUITE_W}
        depth={SUITE_D}
        position={[0, 0, 0]}
        onClick={handleFloorClick}
      />

      {/* Luxury Warm Area Rug under Executive Desk & Guest Sofa */}
      <mesh position={[0.4, 0.015, 2.7]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[7.8, 5.2]} />
        <meshStandardMaterial color="#ece2d0" roughness={0.92} />
      </mesh>

      {/* Suite Perimeter Walls */}
      <mesh position={[0, 2.35, -SUITE_D / 2 - 0.12]} receiveShadow>
        <boxGeometry args={[SUITE_W + 0.5, 4.7, 0.25]} />
        <meshStandardMaterial color={wallPalette.mainHex} roughness={0.85} />
      </mesh>
      <mesh position={[-SUITE_W / 2 - 0.12, 2.0, 0]} receiveShadow>
        <boxGeometry args={[0.25, 4.0, SUITE_D + 0.3]} />
        <meshStandardMaterial color={wallPalette.sideHex} roughness={0.85} />
      </mesh>
      <mesh position={[SUITE_W / 2 + 0.12, 1.5, 0]} receiveShadow>
        <boxGeometry args={[0.25, 3.0, SUITE_D + 0.3]} />
        <meshStandardMaterial color={wallPalette.sideHex} roughness={0.85} />
      </mesh>

      {/* North Feature Poster Wall + Twin Executive Bookshelves */}
      <OwnerFeaturePoster
        workspaceName={workspaceName}
        posterUrl={posterUrl}
        welcomeBanner={welcomeBanner}
      />

      {[-5.0, 5.0].map((bx, idx) => (
        <group key={idx} position={[bx, 0, -SUITE_D / 2 + 0.5]}>
          <mesh position={[0, 1.6, 0]} castShadow receiveShadow>
            <boxGeometry args={[2.1, 3.2, 0.65]} />
            <meshStandardMaterial color="#442c1c" roughness={0.5} />
          </mesh>
          {[0.65, 1.35, 2.05, 2.7].map((sy, sIdx) => (
            <group key={sIdx} position={[0, sy, 0.08]}>
              <mesh>
                <boxGeometry args={[1.88, 0.06, 0.52]} />
                <meshStandardMaterial color="#784f2f" />
              </mesh>
              {[-0.6, -0.2, 0.25, 0.58].map((kx, kIdx) => (
                <mesh key={kIdx} position={[kx, 0.2, 0.04]} castShadow>
                  <boxGeometry args={[0.22, 0.34, 0.26]} />
                  <meshStandardMaterial
                    color={
                      ["#1e3a8a", "#991b1b", "#0f766e", "#b45309"][
                        (sIdx + kIdx) % 4
                      ]
                    }
                    roughness={0.65}
                  />
                </mesh>
              ))}
            </group>
          ))}
        </group>
      ))}

      {/* Left-Wall Matching Exit Door back to Main Office */}
      <OwnerExitDoor3D
        hideHtmlOverlays={hideHtmlOverlays}
        onExit={onExitOwnerOffice}
      />

      {/* Large Executive Owner Desk (clickable -> opens Owner Virtual Desk Modal) */}
      <group
        position={[0.4, 0, -1.6]}
        onPointerOver={(e) => {
          e.stopPropagation();
          setDeskHovered(true);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setDeskHovered(false);
          document.body.style.cursor = "auto";
        }}
        onClick={(e) => {
          e.stopPropagation();
          onClickExecutiveDesk();
        }}
      >
        <mesh position={[0, 0.78, 0]} castShadow receiveShadow>
          <boxGeometry args={[3.6, 0.1, 1.4]} />
          <meshStandardMaterial
            color={deskHovered ? "#b45309" : deskPalette.baseHex}
            roughness={0.42}
            metalness={0.04}
          />
        </mesh>
        <mesh position={[0, 0.4, 0.62]} castShadow>
          <boxGeometry args={[3.4, 0.72, 0.08]} />
          <meshStandardMaterial color={deskPalette.modestyHex} roughness={0.5} />
        </mesh>
        {[
          [-1.68, 0.38, -0.58],
          [1.68, 0.38, -0.58],
          [-1.68, 0.38, 0.58],
          [1.68, 0.38, 0.58],
        ].map(([lx, ly, lz], i) => (
          <mesh key={i} position={[lx, ly, lz]} castShadow>
            <boxGeometry args={[0.09, 0.76, 0.09]} />
            <meshStandardMaterial color={deskPalette.legHex} />
          </mesh>
        ))}

        {/* Ultrawide Executive Monitor (facing North toward Owner seated at -Z) */}
        <group position={[0.15, 0, 0.22]} rotation={[0, Math.PI, 0]}>
          <mesh position={[0, 0.84, -0.05]}>
            <boxGeometry args={[0.38, 0.025, 0.18]} />
            <meshStandardMaterial color="#334155" metalness={0.5} />
          </mesh>
          <mesh position={[0, 1.0, -0.045]}>
            <boxGeometry args={[0.08, 0.3, 0.028]} />
            <meshStandardMaterial color="#334155" metalness={0.5} />
          </mesh>
          <mesh position={[0, 1.2, 0]} castShadow>
            <boxGeometry args={[1.45, 0.56, 0.05]} />
            <meshStandardMaterial color="#0f172a" />
          </mesh>
          <mesh position={[0, 1.2, 0.028]}>
            <planeGeometry args={[1.36, 0.48]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#0284c7"
              emissiveIntensity={0.38}
            />
          </mesh>
        </group>

        {/* Gold Desk Nameplate */}
        <mesh position={[-1.05, 0.89, 0.52]} rotation={[-0.25, 0, 0]} castShadow>
          <boxGeometry args={[0.72, 0.16, 0.05]} />
          <meshStandardMaterial color="#fbbf24" metalness={0.85} roughness={0.2} />
        </mesh>

        {/* Executive High-Back Leather Chair */}
        <group position={[0, 0, -1.25]}>
          <mesh position={[0, 0.46, 0]} castShadow>
            <cylinderGeometry args={[0.36, 0.36, 0.1, 16]} />
            <meshStandardMaterial color="#78350f" roughness={0.45} />
          </mesh>
          <mesh position={[0, 0.22, 0]}>
            <cylinderGeometry args={[0.055, 0.055, 0.44, 8]} />
            <meshStandardMaterial color="#1e293b" />
          </mesh>
          <mesh position={[0, 0.88, -0.3]} castShadow>
            <boxGeometry args={[0.62, 0.82, 0.1]} />
            <meshStandardMaterial color="#78350f" roughness={0.45} />
          </mesh>
        </group>

        {deskHovered && !hideHtmlOverlays && (
          <Html
            position={[0, 1.85, 0]}
            center
            distanceFactor={15}
            zIndexRange={[10, 0]}
            style={{ pointerEvents: "none" }}
          >
            <div className="rounded-lg border border-amber-400/60 bg-slate-950/90 px-2.5 py-1 text-[10px] font-semibold whitespace-nowrap text-amber-200 shadow-lg">
              點擊開啟老闆虛擬辦公桌
            </div>
          </Html>
        )}
      </group>

      {/* VIP Guest Sofa Lounge Area (South-Center of Suite) */}
      <group position={[0.4, 0, 2.7]}>
        {/* 3-Seater Executive Sofa */}
        <mesh position={[0, 0.36, 1.55]} castShadow receiveShadow>
          <boxGeometry args={[3.9, 0.56, 1.05]} />
          <meshStandardMaterial color="#334155" roughness={0.65} />
        </mesh>
        <mesh position={[0, 0.78, 1.98]} castShadow>
          <boxGeometry args={[3.9, 0.56, 0.22]} />
          <meshStandardMaterial color="#1e293b" roughness={0.65} />
        </mesh>
        {/* Armrests */}
        <mesh position={[-1.88, 0.56, 1.55]} castShadow>
          <boxGeometry args={[0.2, 0.42, 1.05]} />
          <meshStandardMaterial color="#1e293b" roughness={0.65} />
        </mesh>
        <mesh position={[1.88, 0.56, 1.55]} castShadow>
          <boxGeometry args={[0.2, 0.42, 1.05]} />
          <meshStandardMaterial color="#1e293b" roughness={0.65} />
        </mesh>

        {/* Guest Red Accent Armchair on East side — rotated +Math.PI/2 so cushion faces LEFT toward coffee table & navy sofa */}
        <group position={[2.85, 0, -0.1]} rotation={[0, Math.PI / 2, 0]}>
          {/* Seat Cushion */}
          <mesh position={[0, 0.36, 0]} castShadow receiveShadow>
            <boxGeometry args={[1.35, 0.54, 0.95]} />
            <meshStandardMaterial color="#991b1b" roughness={0.62} />
          </mesh>
          {/* Backrest on outer East side (+0.38 local Z -> +X world) */}
          <mesh position={[0, 0.74, 0.38]} castShadow>
            <boxGeometry args={[1.35, 0.52, 0.2]} />
            <meshStandardMaterial color="#7f1d1d" roughness={0.62} />
          </mesh>
          {/* Matching Left & Right Armrests */}
          <mesh position={[-0.6, 0.56, 0]} castShadow>
            <boxGeometry args={[0.18, 0.38, 0.95]} />
            <meshStandardMaterial color="#7f1d1d" roughness={0.62} />
          </mesh>
          <mesh position={[0.6, 0.56, 0]} castShadow>
            <boxGeometry args={[0.18, 0.38, 0.95]} />
            <meshStandardMaterial color="#7f1d1d" roughness={0.62} />
          </mesh>
        </group>

        {/* Smoked Glass & Brass Coffee Table */}
        <mesh position={[0, 0.44, -0.05]} castShadow receiveShadow>
          <boxGeometry args={[2.2, 0.08, 1.15]} />
          <meshStandardMaterial
            color="#0f172a"
            metalness={0.35}
            roughness={0.18}
            transparent
            opacity={0.82}
          />
        </mesh>
        {[
          [-0.95, 0.22, -0.45],
          [0.95, 0.22, -0.45],
          [-0.95, 0.22, 0.35],
          [0.95, 0.22, 0.35],
        ].map(([lx, ly, lz], i) => (
          <mesh key={i} position={[lx, ly, lz]} castShadow>
            <boxGeometry args={[0.06, 0.44, 0.06]} />
            <meshStandardMaterial color="#d97706" metalness={0.85} roughness={0.25} />
          </mesh>
        ))}
      </group>

      {/* Interactive 3D Decor Pedestal Stand (Clicking opens Customization Panel!) */}
      <group
        position={[5.4, 0, -0.6]}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "auto";
        }}
        onClick={(e) => {
          e.stopPropagation();
          onOpenCustomization();
        }}
      >
        <mesh position={[0, 0.55, 0]} castShadow>
          <cylinderGeometry args={[0.45, 0.5, 1.1, 20]} />
          <meshStandardMaterial color="#1e293b" roughness={0.4} metalness={0.4} />
        </mesh>
        <mesh position={[0, 1.24, 0]} rotation={[-0.3, -0.5, 0]} castShadow>
          <boxGeometry args={[0.92, 0.6, 0.06]} />
          <meshStandardMaterial
            color="#f59e0b"
            emissive="#b45309"
            emissiveIntensity={0.35}
          />
        </mesh>
      </group>

      {/* Lush Corner Plants */}
      {[
        [-6.3, -5.2],
        [6.3, 4.8],
      ].map(([px, pz], idx) => (
        <group key={idx} position={[px, 0, pz]}>
          <mesh position={[0, 0.32, 0]} castShadow>
            <cylinderGeometry args={[0.35, 0.26, 0.64, 14]} />
            <meshStandardMaterial color="#f5f5f4" />
          </mesh>
          <mesh position={[0, 1.05, 0]} castShadow>
            <dodecahedronGeometry args={[0.55]} />
            <meshStandardMaterial color="#15803d" roughness={0.75} />
          </mesh>
        </group>
      ))}

      {/* Click Ripple */}
      {clickMarker && (
        <mesh
          position={[clickMarker[0], 0.04, clickMarker[1]]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[0.25, 0.42, 24]} />
          <meshBasicMaterial color="#f59e0b" transparent opacity={0.85} />
        </mesh>
      )}

      {/* Owner Avatar inside Private Office */}
      <AvatarMesh3D
        x={avatarPos[0]}
        z={avatarPos[1]}
        displayName={currentMember.display_name}
        role={currentMember.role}
        department={currentMember.department}
        jobTitle={currentMember.job_title}
        outfitColor={myOutfitColor || currentMember.outfit_color || "#1e293b"}
        customModelUrl={myCustomModelUrl ?? currentMember.custom_model_url ?? null}
        idleAnimName={myIdleAnimName ?? currentMember.idle_anim_name ?? null}
        moveAnimName={myMoveAnimName ?? currentMember.move_anim_name ?? null}
        modelYOffset={myModelYOffset ?? currentMember.model_y_offset ?? 0}
        isMoving={ownerIsMoving}
        isSeated={
          !ownerIsMoving &&
          Math.hypot(avatarPos[0] - 0.4, avatarPos[1] - -2.85) <= 0.3
        }
        statusNote={statusNote}
        isDnd={isDnd}
        isSelf
        hideHtmlOverlays={hideHtmlOverlays}
      />

      <OrbitControls
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI / 2.2}
        minPolarAngle={0.35}
        minDistance={6}
        maxDistance={23}
        target={[0, 0.8, -0.3]}
      />
    </>
  );
}

export function OwnerOfficeScene3D(props: OwnerOfficeScene3DProps) {
  return (
    <div className="relative z-0 h-full w-full isolate">
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ position: [0, 10.2, 12.2], fov: 44 }}
      >
        <OwnerOfficeWorld {...props} />
      </Canvas>
    </div>
  );
}
