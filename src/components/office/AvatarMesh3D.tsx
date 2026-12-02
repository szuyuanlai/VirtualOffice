"use client";

import { useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { formatRoleLabel, getStatusIndicator } from "@/lib/format";
import type { MemberRole } from "@/types/database";
import { Mic, MicOff } from "lucide-react";

export interface AvatarMesh3DProps {
  x: number;
  z: number;
  fixedRotationY?: number;
  displayName: string;
  role: MemberRole;
  jobTitle?: string;
  outfitColor: string;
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
 * Used across both the main 3D Office and Independent 3D Meeting Rooms.
 */
export function AvatarMesh3D({
  x,
  z,
  fixedRotationY,
  displayName,
  role,
  jobTitle,
  outfitColor,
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
      if (fixedRotationY === undefined) {
        grp.rotation.y = Math.atan2(dx, dz);
      }
    } else {
      grp.position.set(x, 0, z);
    }

    if (fixedRotationY !== undefined) {
      grp.rotation.y = fixedRotationY;
    }
  });

  const indicator = getStatusIndicator(isDnd, statusNote);
  const primaryColor = outfitColor || "#3b82f6";

  return (
    <group
      ref={groupRef}
      position={[x, 0, z]}
      rotation={[0, fixedRotationY ?? 0, 0]}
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
      {/* Ground selection ring (Owner gets golden halo ring) */}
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

      {/* Role-Specific Upper Body Outfit */}
      {role === "owner" ? (
        <group>
          <mesh position={[0, 0.76, 0]} castShadow>
            <boxGeometry args={[0.56, 0.62, 0.32]} />
            <meshStandardMaterial
              color={primaryColor}
              roughness={0.38}
              emissive={hovered ? primaryColor : "#000000"}
              emissiveIntensity={hovered ? 0.25 : 0}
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
              emissive={hovered ? primaryColor : "#000000"}
              emissiveIntensity={hovered ? 0.25 : 0}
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

      {/* Overhead Floating Name + Unified Status Light + Translucent Meeting Room Mic Status Badge */}
      {!hideHtmlOverlays && (
        <Html
          position={[
            0,
            role === "owner"
              ? showMicStatus
                ? 2.34
                : 2.18
              : showMicStatus
              ? 2.18
              : 2.02,
            0,
          ]}
          center
          distanceFactor={15}
          zIndexRange={[10, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="flex flex-col items-center gap-1 select-none">
            {/* Translucent Circular Meeting Room Microphone Badge directly above name pill */}
            {showMicStatus && (
              <span
                title={isMicOpen ? "開麥發言中" : "已靜音 / 關麥"}
                aria-label={isMicOpen ? "開麥中" : "關麥中"}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-sm text-white shadow-md ${
                  isMicOpen
                    ? "bg-emerald-500/35 border-emerald-400/50"
                    : "bg-red-500/35 border-red-400/50"
                }`}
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

            <div className="flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900/90 px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-white shadow-md">
              <span className={`h-2 w-2 rounded-full ${indicator.dotClass}`} />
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
