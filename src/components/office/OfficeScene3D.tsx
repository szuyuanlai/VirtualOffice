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
import type {
  PresenceStatus,
  PresenceUserState,
  SeatId,
  WorkspaceMember,
} from "@/types/database";

interface OfficeScene3DProps {
  currentMember: WorkspaceMember;
  activeMembers: WorkspaceMember[];
  myPosition: [number, number];
  teleportSeq: number;
  peers: Record<string, PresenceUserState>;
  activeProjectionStream: MediaStream | null;
  activeProjectionPresenter: string | null;
  onMovePosition: (nextPos: [number, number]) => void;
  onClickDesk: (member: WorkspaceMember) => void;
  onClickColleague: (member: WorkspaceMember) => void;
}

function getStatusColor(status: PresenceStatus): string {
  switch (status) {
    case "online":
      return "#34d399";
    case "dnd":
      return "#f59e0b";
    case "in_meeting":
      return "#38bdf8";
    case "away":
      return "#94a3b8";
  }
}

function DeskUnit({
  anchor,
  occupant,
  isMine,
  onClickDesk,
}: {
  anchor: SeatAnchor;
  occupant?: WorkspaceMember;
  isMine: boolean;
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
        {/* Tabletop */}
        <mesh position={[0, 0.76, 0]} castShadow receiveShadow>
          <boxGeometry args={[2.1, 0.08, 1.05]} />
          <meshStandardMaterial
            color={
              hovered
                ? "#6366f1"
                : isMine
                ? "#334155"
                : occupant
                ? "#273449"
                : "#1e293b"
            }
            roughness={0.5}
          />
        </mesh>

        {/* Desk legs */}
        {[
          [-0.95, 0.38, -0.42],
          [0.95, 0.38, -0.42],
          [-0.95, 0.38, 0.42],
          [0.95, 0.38, 0.42],
        ].map(([lx, ly, lz], i) => (
          <mesh key={i} position={[lx, ly, lz]} castShadow>
            <boxGeometry args={[0.07, 0.76, 0.07]} />
            <meshStandardMaterial color="#0f172a" roughness={0.7} />
          </mesh>
        ))}

        {/* Monitor stand & screen */}
        <mesh position={[0, 0.9, -0.22]} castShadow>
          <boxGeometry args={[0.12, 0.22, 0.1]} />
          <meshStandardMaterial color="#0f172a" />
        </mesh>
        <mesh position={[0, 1.15, -0.2]} castShadow>
          <boxGeometry args={[0.96, 0.52, 0.05]} />
          <meshStandardMaterial color="#0f172a" />
        </mesh>
        {/* Screen glow surface */}
        <mesh position={[0, 1.15, -0.17]}>
          <planeGeometry args={[0.88, 0.44]} />
          <meshStandardMaterial
            color={occupant ? (isMine ? "#38bdf8" : "#4f46e5") : "#1e293b"}
            emissive={occupant ? (isMine ? "#0284c7" : "#3730a3") : "#000000"}
            emissiveIntensity={occupant ? 0.55 : 0}
          />
        </mesh>

        {/* Keyboard */}
        <mesh position={[0, 0.81, 0.14]}>
          <boxGeometry args={[0.56, 0.025, 0.19]} />
          <meshStandardMaterial color="#334155" />
        </mesh>

        {/* Public Yellow Sticky Note pinned on monitor/desk */}
        {hasSticky && (
          <mesh position={[0.42, 1.24, -0.16]} rotation={[0, 0, -0.08]}>
            <boxGeometry args={[0.17, 0.17, 0.02]} />
            <meshStandardMaterial
              color="#fde047"
              emissive="#eab308"
              emissiveIntensity={0.3}
            />
          </mesh>
        )}

        {/* Seat ID floor plate */}
        <Html
          position={[0, 0.08, -0.72]}
          center
          distanceFactor={18}
          style={{ pointerEvents: "none" }}
        >
          <div className="rounded bg-slate-900/80 px-1.5 py-0.5 font-mono text-[9px] whitespace-nowrap text-slate-400">
            {anchor.id}
            {occupant ? ` · ${occupant.display_name}` : " · 空位"}
          </div>
        </Html>
      </group>

      {/* Office Chair */}
      <group position={[cx, cy, cz]}>
        <mesh position={[0, 0.45, 0]} castShadow>
          <cylinderGeometry args={[0.32, 0.32, 0.08, 16]} />
          <meshStandardMaterial
            color={isMine ? "#4f46e5" : "#334155"}
            roughness={0.6}
          />
        </mesh>
        <mesh position={[0, 0.22, 0]}>
          <cylinderGeometry args={[0.05, 0.05, 0.42, 8]} />
          <meshStandardMaterial color="#0f172a" />
        </mesh>
        <mesh position={[0, 0.76, 0.26]} castShadow>
          <boxGeometry args={[0.54, 0.55, 0.08]} />
          <meshStandardMaterial
            color={isMine ? "#4f46e5" : "#334155"}
            roughness={0.6}
          />
        </mesh>
      </group>
    </group>
  );
}

function ProjectionScreen3D({
  stream,
  presenterName,
}: {
  stream: MediaStream | null;
  presenterName: string | null;
}) {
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
    <group position={[9.1, 2.35, -8.35]}>
      {/* Screen frame */}
      <mesh castShadow>
        <boxGeometry args={[5.4, 3.05, 0.14]} />
        <meshStandardMaterial color="#0f172a" roughness={0.4} metalness={0.4} />
      </mesh>

      {/* Live Projection Canvas */}
      <mesh position={[0, 0, 0.08]}>
        <planeGeometry args={[5.1, 2.75]} />
        {videoTexture ? (
          <meshBasicMaterial map={videoTexture} toneMapped={false} />
        ) : (
          <meshStandardMaterial
            color="#0c192c"
            emissive="#0ea5e9"
            emissiveIntensity={0.14}
          />
        )}
      </mesh>

      {/* Screen status label */}
      <Html
        position={[0, 1.75, 0.1]}
        center
        distanceFactor={16}
        style={{ pointerEvents: "none" }}
      >
        <div className="rounded-full border border-cyan-500/40 bg-slate-950/85 px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap text-cyan-300 shadow">
          {presenterName
            ? `虛擬投影幕 · ${presenterName}`
            : "虛擬投影幕（進入會議室解鎖分享）"}
        </div>
      </Html>
    </group>
  );
}

function Avatar3D({
  x,
  z,
  displayName,
  color,
  status,
  statusNote,
  isDnd,
  isSelf,
  onClick,
}: {
  x: number;
  z: number;
  displayName: string;
  color: string;
  status: PresenceStatus;
  statusNote: string;
  isDnd: boolean;
  isSelf: boolean;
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

  const ledColor = getStatusColor(status);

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
      {/* Ground selection ring */}
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.42, 0.52, 24]} />
        <meshBasicMaterial
          color={isSelf ? "#818cf8" : hovered ? "#34d399" : ledColor}
          transparent
          opacity={isSelf || hovered ? 0.9 : 0.45}
        />
      </mesh>

      {/* Body capsule */}
      <mesh position={[0, 0.65, 0]} castShadow>
        <capsuleGeometry args={[0.27, 0.55, 8, 16]} />
        <meshStandardMaterial
          color={color}
          roughness={0.35}
          emissive={hovered ? color : "#000000"}
          emissiveIntensity={hovered ? 0.35 : 0}
        />
      </mesh>

      {/* Head */}
      <mesh position={[0, 1.32, 0]} castShadow>
        <sphereGeometry args={[0.25, 20, 20]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.4} />
      </mesh>

      {/* Subtle directional visor */}
      <mesh position={[0, 1.34, 0.21]}>
        <boxGeometry args={[0.22, 0.08, 0.06]} />
        <meshStandardMaterial color="#0f172a" roughness={0.2} />
      </mesh>

      {/* Overhead Floating Name + Status Light + Note */}
      <Html
        position={[0, 1.98, 0]}
        center
        distanceFactor={15}
        style={{ pointerEvents: "none" }}
      >
        <div className="flex flex-col items-center gap-0.5 select-none">
          <div className="flex items-center gap-1.5 rounded-full border border-white/15 bg-slate-950/90 px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-white shadow-lg">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: ledColor }}
            />
            <span>
              {displayName}
              {isSelf ? " (我)" : ""}
            </span>
            {isDnd && (
              <span className="rounded bg-amber-500/25 px-1 text-[9px] text-amber-300">
                勿擾
              </span>
            )}
          </div>
          {statusNote && (
            <div className="max-w-[140px] truncate rounded-md bg-slate-900/80 px-1.5 py-0.5 text-[9px] text-slate-300">
              {statusNote}
            </div>
          )}
        </div>
      </Html>
    </group>
  );
}

function OfficeWorld({
  currentMember,
  activeMembers,
  myPosition,
  teleportSeq,
  peers,
  activeProjectionStream,
  activeProjectionPresenter,
  onMovePosition,
  onClickDesk,
  onClickColleague,
}: OfficeScene3DProps) {
  const myPosRef = useRef<[number, number]>(myPosition);
  const targetPosRef = useRef<[number, number] | null>(null);
  const [clickMarker, setClickMarker] = useState<[number, number] | null>(null);
  const keysRef = useRef<Set<string>>(new Set());
  const lastBroadcastPosRef = useRef<[number, number]>(myPosition);

  // Synchronize external teleport events immediately
  useEffect(() => {
    myPosRef.current = myPosition;
    targetPosRef.current = null;
    setClickMarker(null);
    lastBroadcastPosRef.current = myPosition;
  }, [teleportSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  // Arrow keys & WASD listeners (ignoring focused form fields)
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

  // Frame-by-frame smooth walking for keyboard & click-to-move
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
      <color attach="background" args={["#090d16"]} />
      <ambientLight intensity={0.75} />
      <directionalLight
        position={[10, 18, 10]}
        intensity={1.15}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-18}
        shadow-camera-right={18}
        shadow-camera-top={14}
        shadow-camera-bottom={-14}
      />
      <pointLight position={[-6, 6, 5]} intensity={0.45} color="#38bdf8" />
      <pointLight position={[9, 6, -2]} intensity={0.5} color="#818cf8" />

      {/* Main Clickable Floor */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0, 0]}
        receiveShadow
        onClick={handleFloorClick}
      >
        <planeGeometry args={[28, 20]} />
        <meshStandardMaterial color="#111827" roughness={0.9} />
      </mesh>
      <gridHelper args={[28, 28, "#1e293b", "#172033"]} position={[0, 0.01, 0]} />

      {/* Perimeter Low Walls */}
      <mesh position={[0, 0.55, -10]} receiveShadow>
        <boxGeometry args={[28.4, 1.1, 0.25]} />
        <meshStandardMaterial color="#1e293b" />
      </mesh>
      <mesh position={[-14, 0.55, 0]} receiveShadow>
        <boxGeometry args={[0.25, 1.1, 20]} />
        <meshStandardMaterial color="#1e293b" />
      </mesh>
      <mesh position={[14, 0.55, 0]} receiveShadow>
        <boxGeometry args={[0.25, 1.1, 20]} />
        <meshStandardMaterial color="#1e293b" />
      </mesh>

      {/* --- ZONE 1: 10 Dedicated Workstations --- */}
      <mesh position={[-4.0, 0.015, -2.9]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[16.2, 9.8]} />
        <meshStandardMaterial color="#162033" roughness={0.95} />
      </mesh>
      <Html position={[-11.0, 0.15, -7.4]} style={{ pointerEvents: "none" }}>
        <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-indigo-300">
          專屬辦公區 (10 席)
        </span>
      </Html>

      {SEAT_ANCHORS.map((anchor) => {
        const occ = occupantBySeat.get(anchor.id);
        return (
          <DeskUnit
            key={anchor.id}
            anchor={anchor}
            occupant={occ}
            isMine={occ?.id === currentMember.id}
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
        >
          <planeGeometry
            args={[
              LOUNGE_BOUNDS.maxX - LOUNGE_BOUNDS.minX,
              LOUNGE_BOUNDS.maxZ - LOUNGE_BOUNDS.minZ,
            ]}
          />
          <meshStandardMaterial color="#0f292b" roughness={0.9} />
        </mesh>

        <Html position={[-11.6, 0.2, 3.6]} style={{ pointerEvents: "none" }}>
          <span className="rounded bg-teal-500/25 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-teal-200">
            共享流動工位區 (Lounge)
          </span>
        </Html>

        {/* Lounge Sofas */}
        <mesh position={[-9.5, 0.35, 7.6]} castShadow receiveShadow>
          <boxGeometry args={[3.4, 0.55, 1.0]} />
          <meshStandardMaterial color="#0d9488" roughness={0.8} />
        </mesh>
        <mesh position={[-9.5, 0.72, 8.0]} castShadow>
          <boxGeometry args={[3.4, 0.5, 0.22]} />
          <meshStandardMaterial color="#0f766e" roughness={0.8} />
        </mesh>

        {/* Cafe round tables */}
        {[
          [-5.2, 6.2],
          [-1.2, 6.2],
        ].map(([tx, tz], idx) => (
          <group key={idx} position={[tx, 0, tz]}>
            <mesh position={[0, 0.72, 0]} castShadow>
              <cylinderGeometry args={[0.9, 0.9, 0.08, 24]} />
              <meshStandardMaterial color="#78350f" roughness={0.6} />
            </mesh>
            <mesh position={[0, 0.36, 0]}>
              <cylinderGeometry args={[0.1, 0.14, 0.72, 12]} />
              <meshStandardMaterial color="#1e293b" />
            </mesh>
          </group>
        ))}

        {/* Coffee Bar Counter */}
        <mesh position={[1.8, 0.52, 7.5]} castShadow>
          <boxGeometry args={[2.2, 1.04, 0.9]} />
          <meshStandardMaterial color="#451a03" roughness={0.6} />
        </mesh>

        {/* Potted Plants */}
        {[
          [-12.0, 8.2],
          [3.0, 4.0],
        ].map(([px, pz], idx) => (
          <group key={idx} position={[px, 0, pz]}>
            <mesh position={[0, 0.25, 0]} castShadow>
              <cylinderGeometry args={[0.3, 0.22, 0.5, 12]} />
              <meshStandardMaterial color="#92400e" />
            </mesh>
            <mesh position={[0, 0.8, 0]} castShadow>
              <dodecahedronGeometry args={[0.45]} />
              <meshStandardMaterial color="#15803d" roughness={0.8} />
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
        >
          <planeGeometry
            args={[
              MEETING_ROOM_BOUNDS.maxX - MEETING_ROOM_BOUNDS.minX,
              MEETING_ROOM_BOUNDS.maxZ - MEETING_ROOM_BOUNDS.minZ,
            ]}
          />
          <meshStandardMaterial color="#17203a" roughness={0.85} />
        </mesh>

        {/* Glass Partition Walls with open doorway gap */}
        <mesh position={[4.9, 1.25, -5.0]}>
          <boxGeometry args={[0.12, 2.5, 7.6]} />
          <meshStandardMaterial
            color="#38bdf8"
            transparent
            opacity={0.18}
            roughness={0.1}
          />
        </mesh>
        <mesh position={[4.9, 1.25, 5.4]}>
          <boxGeometry args={[0.12, 2.5, 7.0]} />
          <meshStandardMaterial
            color="#38bdf8"
            transparent
            opacity={0.18}
            roughness={0.1}
          />
        </mesh>

        <Html position={[5.6, 0.2, 8.0]} style={{ pointerEvents: "none" }}>
          <span className="rounded bg-cyan-500/25 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-cyan-200">
            多人語音會議室 (進入解鎖語音與投影)
          </span>
        </Html>

        {/* Large Conference Table */}
        <mesh position={[9.1, 0.76, -1.2]} castShadow receiveShadow>
          <boxGeometry args={[3.4, 0.1, 7.2]} />
          <meshStandardMaterial color="#1e293b" roughness={0.4} metalness={0.2} />
        </mesh>
        <mesh position={[9.1, 0.38, -3.6]}>
          <boxGeometry args={[1.8, 0.74, 0.3]} />
          <meshStandardMaterial color="#0f172a" />
        </mesh>
        <mesh position={[9.1, 0.38, 1.2]}>
          <boxGeometry args={[1.8, 0.74, 0.3]} />
          <meshStandardMaterial color="#0f172a" />
        </mesh>

        {/* Live 3D Virtual Projection Screen */}
        <ProjectionScreen3D
          stream={activeProjectionStream}
          presenterName={activeProjectionPresenter}
        />
      </group>

      {/* Floor Click Target Ripple */}
      {clickMarker && (
        <mesh
          position={[clickMarker[0], 0.04, clickMarker[1]]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[0.25, 0.4, 24]} />
          <meshBasicMaterial color="#38bdf8" transparent opacity={0.8} />
        </mesh>
      )}

      {/* Current User Avatar */}
      <Avatar3D
        x={myPosition[0]}
        z={myPosition[1]}
        displayName={currentMember.display_name}
        color={currentMember.profiles?.avatar_color || "#6366f1"}
        status={myPeer?.status ?? (currentMember.is_dnd ? "dnd" : "online")}
        statusNote={myPeer?.statusNote ?? currentMember.status_note}
        isDnd={myPeer?.isDnd ?? currentMember.is_dnd}
        isSelf
      />

      {/* Online Colleagues Avatars */}
      {otherPeers.map((peer) => {
        const mem = memberById.get(peer.memberId);
        return (
          <Avatar3D
            key={peer.memberId}
            x={peer.x}
            z={peer.z}
            displayName={peer.displayName}
            color={peer.avatarColor}
            status={peer.status}
            statusNote={peer.statusNote}
            isDnd={peer.isDnd}
            isSelf={false}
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
    <div className="h-full w-full">
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ position: [0, 17, 17], fov: 42 }}
      >
        <OfficeWorld {...props} />
      </Canvas>
    </div>
  );
}
