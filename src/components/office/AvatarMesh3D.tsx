"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { getStatusIndicator } from "@/lib/format";
import {
  CUSTOM_AVATAR_SEATED_Y_OFFSET,
  CUSTOM_AVATAR_TARGET_HEIGHT,
  SafeCustomAvatarMesh,
  clampModelYOffset,
} from "./CustomAvatarMesh";
import type { MemberRole } from "@/types/database";
import { Mic, MicOff } from "lucide-react";

function normalizeAngleDelta(delta: number): number {
  let a = delta;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export interface AvatarMesh3DProps {
  x: number;
  z: number;
  fixedRotationY?: number;
  displayName: string;
  role: MemberRole;
  department?: string;
  jobTitle?: string;
  outfitColor: string;
  customModelUrl?: string | null;
  idleAnimName?: string | null;
  moveAnimName?: string | null;
  modelYOffset?: number | null;
  isMoving?: boolean;
  isSeated?: boolean;
  statusNote: string;
  isDnd: boolean;
  isSelf: boolean;
  hideHtmlOverlays: boolean;
  showMicStatus?: boolean;
  isMicOpen?: boolean;
  onClick?: () => void;
}

/**
 * Shared 3-Tier Role 3D Avatar Model (member / manager / owner) with live outfit_color customization.
 * - Main Lobby & Owner Office (`showMicStatus = false`):
 *     Default overhead shows ONLY a minimalist translucent capsule (status dot + display name).
 *     Hovering either the 3D avatar OR the overhead name capsule smoothly reveals a dark translucent
 *     detail tooltip with Department, Name (+ Job Title), and Full Status Note.
 * - Meeting Room (`showMicStatus = true`):
 *     Always displays the prominent translucent circular Microphone Status Badge (green open / red muted)
 *     directly above the overhead name pill, synced in real time with WebRTC audio state.
 */
export function AvatarMesh3D({
  x,
  z,
  fixedRotationY,
  displayName,
  role,
  department,
  jobTitle,
  outfitColor,
  customModelUrl = null,
  idleAnimName = null,
  moveAnimName = null,
  modelYOffset = 0,
  isMoving = false,
  isSeated = false,
  statusNote,
  isDnd,
  isSelf,
  hideHtmlOverlays,
  showMicStatus = false,
  isMicOpen = false,
  onClick,
}: AvatarMesh3DProps) {
  const groupRef = useRef<THREE.Group | null>(null);
  const posRef = useRef(new THREE.Vector3(x, 0, z));
  const targetRotYRef = useRef<number>(fixedRotationY ?? 0);
  const [isHovered, setIsHovered] = useState(false);
  const [customModelHeight, setCustomModelHeight] = useState<number>(
    CUSTOM_AVATAR_TARGET_HEIGHT
  );
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCustomModelHeight(CUSTOM_AVATAR_TARGET_HEIGHT);
  }, [customModelUrl]);

  const handleHoverEnter = useCallback(() => {
    if (hoverLeaveTimerRef.current) {
      clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
    setIsHovered(true);
    document.body.style.cursor = "pointer";
  }, []);

  const handleHoverLeave = useCallback(() => {
    if (hoverLeaveTimerRef.current) {
      clearTimeout(hoverLeaveTimerRef.current);
    }
    // Small debounce prevents flicker when cursor moves between 3D avatar mesh and overhead <Html> label
    hoverLeaveTimerRef.current = setTimeout(() => {
      hoverLeaveTimerRef.current = null;
      setIsHovered(false);
      document.body.style.cursor = "auto";
    }, 110);
  }, []);

  useEffect(() => {
    return () => {
      if (hoverLeaveTimerRef.current) {
        clearTimeout(hoverLeaveTimerRef.current);
      }
      document.body.style.cursor = "auto";
    };
  }, []);

  useFrame((_, delta) => {
    const grp = groupRef.current;
    if (!grp) return;
    const target = new THREE.Vector3(x, 0, z);
    const dx = target.x - posRef.current.x;
    const dz = target.z - posRef.current.z;
    const dist = Math.hypot(dx, dz);

    if (dist > 0.008) {
      const step = Math.min(1, delta * 9);
      posRef.current.lerp(target, step);
      grp.position.set(posRef.current.x, 0, posRef.current.z);
      if (fixedRotationY === undefined && dist > 0.012) {
        targetRotYRef.current = Math.atan2(dx, dz);
      }
    } else {
      posRef.current.set(x, 0, z);
      grp.position.set(x, 0, z);
    }

    if (fixedRotationY !== undefined) {
      grp.rotation.y = fixedRotationY;
      targetRotYRef.current = fixedRotationY;
    } else {
      // Smooth shortest-angle Y-axis interpolation so the avatar always turns naturally toward movement direction
      const angleDiff = normalizeAngleDelta(
        targetRotYRef.current - grp.rotation.y
      );
      if (Math.abs(angleDiff) > 0.002) {
        grp.rotation.y += angleDiff * Math.min(1, delta * 12);
      }
    }
  });

  const indicator = getStatusIndicator(isDnd, statusNote);
  const primaryColor = outfitColor || "#3b82f6";

  // Resolve department label cleanly (Owner always shows 管理層 / 老闆辦公室)
  const resolvedDepartment =
    role === "owner"
      ? "管理層 / 老闆辦公室"
      : department?.trim() || "綜合部";

  const trimmedNote = (statusNote || "").trim() || "在線工作中";
  const resolvedStatusText = isDnd
    ? trimmedNote && trimmedNote !== "在線工作中"
      ? `勿擾中 · ${trimmedNote}`
      : "勿擾中"
    : trimmedNote;

  const statusDotClass = indicator.dotClass;

  const hasCustomModel = Boolean(customModelUrl?.trim());
  const resolvedUserModelYOffset = hasCustomModel
    ? clampModelYOffset(modelYOffset)
    : 0;
  const seatedOffsetY = hasCustomModel
    ? isSeated
      ? CUSTOM_AVATAR_SEATED_Y_OFFSET
      : 0
    : isSeated
    ? 0.14
    : 0;
  const effectiveCustomHeight = Math.min(
    CUSTOM_AVATAR_TARGET_HEIGHT + 0.35,
    Math.max(2.0, customModelHeight)
  );
  const labelPosY = hasCustomModel
    ? effectiveCustomHeight +
      seatedOffsetY +
      resolvedUserModelYOffset +
      (showMicStatus ? 0.68 : 0.4)
    : (role === "owner"
        ? showMicStatus
          ? 2.28
          : 2.02
        : showMicStatus
        ? 2.12
        : 1.88) + seatedOffsetY;

  // Built-in 3-Tier System Avatar (used directly when no custom `.glb` is set, or as Suspense/ErrorBoundary fallback)
  const defaultAvatarBody = (
    <group position={[0, isSeated ? 0.14 : 0, 0]}>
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

      {/* Role-Specific Upper Body Outfit */}
      {role === "owner" ? (
        <group>
          <mesh position={[0, 0.76, 0]} castShadow>
            <boxGeometry args={[0.56, 0.62, 0.32]} />
            <meshStandardMaterial
              color={primaryColor}
              roughness={0.38}
              emissive={isHovered ? primaryColor : "#000000"}
              emissiveIntensity={isHovered ? 0.22 : 0}
            />
          </mesh>
          <mesh position={[-0.34, 0.74, 0]} rotation={[0, 0, 0.14]} castShadow>
            <capsuleGeometry args={[0.085, 0.36, 6, 12]} />
            <meshStandardMaterial color={primaryColor} roughness={0.38} />
          </mesh>
          <mesh position={[0.34, 0.74, 0]} rotation={[0, 0, -0.14]} castShadow>
            <capsuleGeometry args={[0.085, 0.36, 6, 12]} />
            <meshStandardMaterial color={primaryColor} roughness={0.38} />
          </mesh>
          <mesh position={[0, 0.86, 0.165]}>
            <boxGeometry args={[0.2, 0.38, 0.025]} />
            <meshStandardMaterial color="#ffffff" roughness={0.4} />
          </mesh>
          <mesh position={[-0.12, 0.9, 0.172]} rotation={[0, 0, -0.22]}>
            <boxGeometry args={[0.08, 0.3, 0.03]} />
            <meshStandardMaterial color={primaryColor} roughness={0.3} />
          </mesh>
          <mesh position={[0.12, 0.9, 0.172]} rotation={[0, 0, 0.22]}>
            <boxGeometry args={[0.08, 0.3, 0.03]} />
            <meshStandardMaterial color={primaryColor} roughness={0.3} />
          </mesh>
          <mesh position={[0, 0.83, 0.182]}>
            <boxGeometry args={[0.065, 0.34, 0.02]} />
            <meshStandardMaterial color="#991b1b" roughness={0.3} />
          </mesh>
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
        <group>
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
          <mesh position={[0, 0.74, 0]} castShadow>
            <boxGeometry args={[0.52, 0.48, 0.31]} />
            <meshStandardMaterial
              color={primaryColor}
              roughness={0.42}
              emissive={isHovered ? primaryColor : "#000000"}
              emissiveIntensity={isHovered ? 0.22 : 0}
            />
          </mesh>
          <mesh position={[-0.08, 1.03, 0.13]} rotation={[0.2, 0, -0.35]}>
            <boxGeometry args={[0.12, 0.08, 0.04]} />
            <meshStandardMaterial color="#ffffff" roughness={0.35} />
          </mesh>
          <mesh position={[0.08, 1.03, 0.13]} rotation={[0.2, 0, 0.35]}>
            <boxGeometry args={[0.12, 0.08, 0.04]} />
            <meshStandardMaterial color="#ffffff" roughness={0.35} />
          </mesh>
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
        <group>
          <mesh position={[0, 0.76, 0]} castShadow>
            <capsuleGeometry args={[0.24, 0.34, 8, 16]} />
            <meshStandardMaterial
              color={primaryColor}
              roughness={0.48}
              emissive={isHovered ? primaryColor : "#000000"}
              emissiveIntensity={isHovered ? 0.22 : 0}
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
    </group>
  );

  return (
    <group
      ref={groupRef}
      position={[x, 0, z]}
      rotation={[0, fixedRotationY ?? 0, 0]}
      onPointerOver={(e) => {
        e.stopPropagation();
        handleHoverEnter();
      }}
      onPointerOut={(e) => {
        e.stopPropagation();
        handleHoverLeave();
      }}
      onClick={(e) => {
        if (!isSelf && onClick) {
          e.stopPropagation();
          onClick();
        }
      }}
    >
      {/* Ground selection ring (Owner gets golden halo ring) */}
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.42, 0.54, 28]} />
        <meshBasicMaterial
          color={
            role === "owner"
              ? "#f59e0b"
              : isSelf
              ? "#4f46e5"
              : isHovered
              ? "#10b981"
              : indicator.hex
          }
          transparent
          opacity={role === "owner" || isSelf || isHovered ? 0.85 : 0.5}
        />
      </mesh>

      {/* Custom `.glb` 3D Model (with Dual-Group isolation, skinned-vertex grounding, height fine-tune & safe fallback) OR System Avatar */}
      {hasCustomModel && customModelUrl ? (
        <SafeCustomAvatarMesh
          url={customModelUrl}
          idleAnimName={idleAnimName}
          moveAnimName={moveAnimName}
          modelYOffset={resolvedUserModelYOffset}
          isMoving={isMoving}
          isSeated={isSeated}
          onResolvedHeight={setCustomModelHeight}
          fallback={defaultAvatarBody}
        />
      ) : (
        defaultAvatarBody
      )}

      {/* Overhead Screen-Space <Html> Label (always visible for every person: semi-transparent box with status dot + name;
          explicitly omits backdrop-filter inside translated <Html> so Chromium/Edge GPU compositing never hides it) */}
      {!hideHtmlOverlays && (
        <Html
          position={[0, labelPosY, 0]}
          center
          zIndexRange={[10, 0]}
        >
          <div
            onMouseEnter={handleHoverEnter}
            onMouseLeave={handleHoverLeave}
            onClick={(e) => {
              if (!isSelf && onClick) {
                e.stopPropagation();
                onClick();
              }
            }}
            className="relative flex cursor-pointer flex-col items-center gap-1.5 select-none"
          >
            {/* Hover Detailed Info Card (Department + Full Name/Job Title + Full Status) */}
            {isHovered && (
              <div
                style={{
                  backgroundColor: "rgba(2, 6, 23, 0.92)",
                  borderColor: "rgba(255, 255, 255, 0.2)",
                }}
                className="pointer-events-none absolute bottom-full left-1/2 mb-2 min-w-[168px] -translate-x-1/2 rounded-2xl border px-3 py-2 text-left text-white shadow-2xl"
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-medium text-indigo-300">
                  <span>部門</span>
                  <span className="truncate font-semibold text-slate-100">
                    {resolvedDepartment}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[10px] text-slate-400">名稱</span>
                  <span className="max-w-[150px] truncate font-bold text-white">
                    {displayName}
                    {jobTitle?.trim() ? ` · ${jobTitle.trim()}` : ""}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 border-t border-white/10 pt-1 text-[10px]">
                  <span className="text-slate-400">狀態</span>
                  <span className="inline-flex max-w-[140px] items-center gap-1.5 font-semibold text-slate-100">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`}
                    />
                    <span className="truncate">{resolvedStatusText}</span>
                  </span>
                </div>
              </div>
            )}

            {/* Meeting Room: Always-Visible Semi-Transparent Circular Microphone Status Badge */}
            {showMicStatus && (
              <span
                title={isMicOpen ? "開麥發言中" : "關麥中（已靜音）"}
                aria-label={isMicOpen ? "開麥中" : "關麥中"}
                style={{
                  backgroundColor: isMicOpen
                    ? "rgba(16, 185, 129, 0.65)"
                    : "rgba(239, 68, 68, 0.65)",
                  borderColor: isMicOpen
                    ? "rgba(110, 231, 183, 0.85)"
                    : "rgba(252, 165, 165, 0.85)",
                }}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border text-white shadow-md transition-colors"
              >
                {isMicOpen ? (
                  <Mic
                    className="h-4 w-4 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]"
                    strokeWidth={2.4}
                  />
                ) : (
                  <MicOff
                    className="h-4 w-4 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]"
                    strokeWidth={2.4}
                  />
                )}
              </span>
            )}

            {/* Always-Visible Overhead Semi-Transparent Box: Status Dot + Display Name */}
            <div
              style={{
                backgroundColor: isHovered
                  ? "rgba(15, 23, 42, 0.86)"
                  : "rgba(15, 23, 42, 0.68)",
                borderColor: isHovered
                  ? "rgba(255, 255, 255, 0.45)"
                  : "rgba(255, 255, 255, 0.28)",
              }}
              className="flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-white shadow-lg transition-colors"
            >
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/45 ${statusDotClass}`}
              />
              <span className="drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)]">
                {displayName}
                {isSelf ? " (我)" : ""}
              </span>
            </div>
          </div>
        </Html>
      )}
    </group>
  );
}
