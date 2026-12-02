"use client";

import { useEffect, useMemo, useState } from "react";
import { Canvas, type ThreeEvent } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  computeMeetingRoomLayout,
  type MeetingChairSlot,
} from "@/lib/office-layout";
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
  MeetingRoom,
  PresenceUserState,
  RoomColorSet,
  WallColor,
  WorkspaceMember,
} from "@/types/database";

export interface MeetingRoomScene3DProps {
  room: MeetingRoom;
  roomTheme?: RoomColorSet;
  floorStyle?: FloorStyle;
  wallColor?: WallColor;
  deskTheme?: DeskTheme;
  currentMember: WorkspaceMember;
  myOutfitColor: string;
  mySeatIndex: number | null;
  myPosition: [number, number];
  teleportSeq: number;
  attendees: PresenceUserState[];
  activeMembers: WorkspaceMember[];
  activeProjectionStream: MediaStream | null;
  hideHtmlOverlays: boolean;
  onMovePosition: (
    nextPos: [number, number],
    seatIndex: number | null
  ) => void;
  onClickColleague: (member: WorkspaceMember) => void;
  onRequestLeaveMeeting: () => void;
}

function buildStandbyScreenTexture(
  roomName: string,
  capacity: number
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 540;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 1024, 540);
    grad.addColorStop(0, "#0f172a");
    grad.addColorStop(1, "#1e293b");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 540);

    ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
    ctx.lineWidth = 4;
    ctx.strokeRect(32, 32, 960, 476);

    ctx.fillStyle = "#38bdf8";
    ctx.font = 'bold 24px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText(
      `VIRTUAL PROJECTION SCREEN · ${capacity} 人會議室`,
      512,
      180
    );

    ctx.fillStyle = "#ffffff";
    ctx.font = 'bold 58px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(roomName, 512, 268);

    ctx.fillStyle = "#94a3b8";
    ctx.font = '23px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(
      "點擊任一空椅子即可入座換位 · 點擊左側「離開會議室」大門可確認退出",
      512,
      352
    );
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function buildExitDoorSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 140;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, 512, 140);
    ctx.fillStyle = "#06b6d4";
    ctx.fillRect(0, 0, 14, 140);
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.font = 'bold 46px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText("離開會議室", 262, 72);
    ctx.fillStyle = "#38bdf8";
    ctx.font = 'bold 22px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText("EXIT DOOR · 點擊大門確認離開", 262, 112);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function RoomProjectionWall({
  roomName,
  capacity,
  northWallZ,
  stream,
}: {
  roomName: string;
  capacity: number;
  northWallZ: number;
  stream: MediaStream | null;
}) {
  const [videoTexture, setVideoTexture] = useState<THREE.VideoTexture | null>(
    null
  );
  const [standbyTexture, setStandbyTexture] =
    useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildStandbyScreenTexture(roomName, capacity);
    setStandbyTexture(tex);
    return () => {
      tex.dispose();
    };
  }, [capacity, roomName]);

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
    <group position={[0, 2.55, northWallZ + 0.22]}>
      <mesh castShadow>
        <boxGeometry args={[7.4, 4.1, 0.16]} />
        <meshStandardMaterial
          color="#0f172a"
          roughness={0.35}
          metalness={0.45}
        />
      </mesh>
      <mesh position={[0, 0, 0.09]}>
        <planeGeometry args={[7.05, 3.75]} />
        {videoTexture ? (
          <meshBasicMaterial map={videoTexture} toneMapped={false} />
        ) : standbyTexture ? (
          <meshBasicMaterial map={standbyTexture} toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#0f172a" />
        )}
      </mesh>
    </group>
  );
}

/**
 * Interactive Clickable Meeting Chair with hover highlight & seat status tooltip.
 * Clicking any empty chair seats the current user on that chair facing the table.
 */
function MeetingChair3D({
  slot,
  occupantName,
  isMine,
  hideHtmlOverlays,
  onClickSit,
}: {
  slot: MeetingChairSlot;
  occupantName: string | null;
  isMine: boolean;
  hideHtmlOverlays: boolean;
  onClickSit: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const canSit = !occupantName || isMine;

  const chairColor = isMine
    ? "#4f46e5"
    : hovered && canSit
    ? "#0ea5e9"
    : slot.isHead
    ? "#334155"
    : "#475569";

  return (
    <group
      position={[slot.x, 0, slot.z]}
      rotation={[0, slot.rotY, 0]}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
        document.body.style.cursor = canSit ? "pointer" : "not-allowed";
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = "auto";
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (canSit) onClickSit();
      }}
    >
      {/* Subtle floor hover / active seat ring */}
      {(hovered || isMine) && (
        <mesh position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.38, 0.52, 24]} />
          <meshBasicMaterial
            color={isMine ? "#6366f1" : canSit ? "#38bdf8" : "#f43f5e"}
            transparent
            opacity={0.7}
          />
        </mesh>
      )}

      {/* Seat cushion */}
      <mesh position={[0, 0.45, 0]} castShadow>
        <cylinderGeometry args={[0.32, 0.32, 0.08, 16]} />
        <meshStandardMaterial
          color={chairColor}
          roughness={0.5}
          emissive={hovered && canSit ? "#0284c7" : "#000000"}
          emissiveIntensity={hovered && canSit ? 0.3 : 0}
        />
      </mesh>
      {/* Base stem */}
      <mesh position={[0, 0.22, 0]}>
        <cylinderGeometry args={[0.045, 0.045, 0.42, 8]} />
        <meshStandardMaterial color="#1e293b" />
      </mesh>
      {/* Backrest (positioned behind seated user at -0.26 local Z) */}
      <mesh position={[0, 0.77, -0.26]} castShadow>
        <boxGeometry args={[0.52, slot.isHead ? 0.64 : 0.54, 0.08]} />
        <meshStandardMaterial
          color={chairColor}
          roughness={0.5}
          emissive={hovered && canSit ? "#0284c7" : "#000000"}
          emissiveIntensity={hovered && canSit ? 0.25 : 0}
        />
      </mesh>

      {/* Hover Tooltip (low zIndexRange, hidden when Modal open) */}
      {hovered && !hideHtmlOverlays && (
        <Html
          position={[0, 1.35, 0]}
          center
          distanceFactor={15}
          zIndexRange={[10, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="rounded-lg border border-slate-700/80 bg-slate-950/92 px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap text-slate-100 shadow-lg">
            {isMine
              ? `${slot.label} · 我的座位`
              : occupantName
              ? `${slot.label} · ${occupantName} 入座中`
              : `點擊入座（${slot.label}）`}
          </div>
        </Html>
      )}
    </group>
  );
}

/**
 * Matching Architectural 3D Exit Door on the Left Wall of the Meeting Room.
 * Click handlers strictly isolated to door frame & leaves (with stopPropagation).
 */
function MeetingExitDoor3D({
  pos,
  hideHtmlOverlays,
  onClickDoor,
}: {
  pos: [number, number, number];
  hideHtmlOverlays: boolean;
  onClickDoor: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [signTex, setSignTex] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildExitDoorSignTexture();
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
    onClickDoor();
  };

  return (
    <group position={pos} rotation={[0, Math.PI / 2, 0]}>
      {/* Floor mat (purely decorative) */}
      <mesh position={[0, 0.025, 0.85]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[2.6, 1.3]} />
        <meshStandardMaterial
          color={hovered ? "#38bdf8" : "#0ea5e9"}
          transparent
          opacity={hovered ? 0.35 : 0.22}
        />
      </mesh>

      {/* Strictly isolated Door Frame & Door Panels */}
      <group
        onPointerOver={handleDoorOver}
        onPointerOut={handleDoorOut}
        onClick={handleDoorClick}
      >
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

        {/* Twin Door Panels */}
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
            emissiveIntensity={hovered ? 0.45 : 0.22}
            transparent
            opacity={0.78}
          />
        </mesh>
        <mesh position={[0.58, 1.55, 0.055]}>
          <planeGeometry args={[0.78, 1.65]} />
          <meshStandardMaterial
            color="#7dd3fc"
            emissive="#0284c7"
            emissiveIntensity={hovered ? 0.45 : 0.22}
            transparent
            opacity={0.78}
          />
        </mesh>

        {/* Stainless Handles */}
        <mesh position={[-0.12, 1.25, 0.09]}>
          <boxGeometry args={[0.045, 0.45, 0.06]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.85} roughness={0.2} />
        </mesh>
        <mesh position={[0.12, 1.25, 0.09]}>
          <boxGeometry args={[0.045, 0.45, 0.06]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.85} roughness={0.2} />
        </mesh>
      </group>

      {/* Overhead Door Plaque */}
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
          distanceFactor={15}
          zIndexRange={[10, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="rounded-lg border border-cyan-400/50 bg-slate-950/90 px-2.5 py-1 text-[10px] font-semibold whitespace-nowrap text-cyan-200 shadow-lg">
            點擊離開會議室
          </div>
        </Html>
      )}
    </group>
  );
}

/**
 * Meeting Room 3D World — Free-roam walking (WASD / Arrow keys / floor clicks) is intentionally DISABLED.
 * Users interact exclusively via:
 *   1. Clicking any empty chair to sit / switch seats facing the conference table
 *   2. Clicking the Left-Wall Exit Door to open the "確定要離開會議室嗎？" confirmation dialog
 */
function MeetingRoomWorld({
  room,
  roomTheme,
  floorStyle = "light_tile",
  currentMember,
  myOutfitColor,
  mySeatIndex,
  attendees,
  activeMembers,
  activeProjectionStream,
  hideHtmlOverlays,
  onMovePosition,
  onClickColleague,
  onRequestLeaveMeeting,
}: MeetingRoomScene3DProps) {
  const spec = useMemo(
    () => computeMeetingRoomLayout(room.capacity ?? 7),
    [room.capacity]
  );
  const resolvedTheme = roomTheme ?? DEFAULT_ROOM_THEMES.meeting;
  const wallPalette = useMemo(
    () => deriveWallPaletteFromHex(resolvedTheme.wall),
    [resolvedTheme.wall]
  );
  const deskPalette = useMemo(
    () => deriveDeskPaletteFromHex(resolvedTheme.desk),
    [resolvedTheme.desk]
  );

  const memberById = useMemo(() => {
    const map = new Map<string, WorkspaceMember>();
    activeMembers.forEach((m) => map.set(m.id, m));
    return map;
  }, [activeMembers]);

  // Build occupied seat map so chairs know who sits on them
  const occupantBySeatIndex = useMemo(() => {
    const map = new Map<number, PresenceUserState>();
    attendees.forEach((peer) => {
      const idx =
        peer.memberId === currentMember.id
          ? mySeatIndex
          : peer.meetingSeatIndex ?? null;
      if (idx !== null && idx >= 0 && idx < spec.chairs.length) {
        map.set(idx, peer);
      }
    });
    return map;
  }, [attendees, currentMember.id, mySeatIndex, spec.chairs.length]);

  return (
    <>
      <color attach="background" args={[wallPalette.bgHex]} />
      <StudioEnvironment />
      <hemisphereLight args={["#ffffff", "#cbd5e1", 0.95]} />
      <ambientLight intensity={0.45} />
      <directionalLight
        position={[8, 17, 10]}
        intensity={1.08}
        castShadow
        shadow-bias={-0.0004}
        shadow-mapSize={[2048, 2048]}
      />

      {/* Dynamic Independent Conference Room Floor (non-interactive — clicking floor does NOT walk) */}
      <CustomFloorMesh
        floorColor={resolvedTheme.floor}
        floorStyle={floorStyle}
        width={spec.roomWidth}
        depth={spec.roomDepth}
        position={[0, 0, spec.roomCenterZ]}
      />

      {/* Subtle Conference Table Rug Accent (keeps custom floor color clearly visible) */}
      <mesh
        position={[0, 0.014, spec.tableCenterZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[6.8, spec.tableLength + 2.4]} />
        <meshStandardMaterial
          color="#ffffff"
          roughness={0.94}
          metalness={0.02}
          transparent
          opacity={0.14}
        />
      </mesh>

      {/* Architectural Walls (colored by Workspace wall_color) */}
      <mesh position={[0, 2.35, spec.northWallZ - 0.12]} receiveShadow>
        <boxGeometry args={[spec.roomWidth + 0.5, 4.7, 0.25]} />
        <meshStandardMaterial color={wallPalette.mainHex} roughness={0.85} />
      </mesh>
      <mesh
        position={[-spec.roomWidth / 2 - 0.12, 2.0, spec.roomCenterZ]}
        receiveShadow
      >
        <boxGeometry args={[0.25, 4.0, spec.roomDepth + 0.3]} />
        <meshStandardMaterial color={wallPalette.sideHex} roughness={0.85} />
      </mesh>
      <mesh
        position={[spec.roomWidth / 2 + 0.12, 1.5, spec.roomCenterZ]}
        receiveShadow
      >
        <boxGeometry args={[0.25, 3.0, spec.roomDepth + 0.3]} />
        <meshStandardMaterial color={wallPalette.sideHex} roughness={0.85} />
      </mesh>

      {/* Left-Wall Matching 3D Exit Door (Click -> Confirmation Dialog) */}
      <MeetingExitDoor3D
        pos={spec.exitDoor.pos}
        hideHtmlOverlays={hideHtmlOverlays}
        onClickDoor={onRequestLeaveMeeting}
      />

      {/* Large Wall-Mounted Virtual Projection Screen */}
      <RoomProjectionWall
        roomName={room.name}
        capacity={spec.capacity}
        northWallZ={spec.northWallZ}
        stream={activeProjectionStream}
      />

      {/* Dynamic-Length Clean Executive Conference Table (table runner removed — pure unified tabletop) */}
      <group position={[0, 0, spec.tableCenterZ]}>
        <mesh position={[0, 0.78, 0]} castShadow receiveShadow>
          <boxGeometry args={[spec.tableWidth, 0.12, spec.tableLength]} />
          <meshStandardMaterial
            color={deskPalette.baseHex}
            roughness={0.42}
            metalness={0.04}
          />
        </mesh>
        {[
          -spec.tableLength * 0.32,
          ...(spec.tableLength > 7.2 ? [0] : []),
          spec.tableLength * 0.32,
        ].map((pz, idx) => (
          <mesh key={idx} position={[0, 0.39, pz]} castShadow>
            <boxGeometry args={[1.65, 0.76, 0.32]} />
            <meshStandardMaterial color={deskPalette.legHex} />
          </mesh>
        ))}
      </group>

      {/* Dynamic Interactive Click-to-Sit Conference Chairs */}
      {spec.chairs.map((slot) => {
        const occ = occupantBySeatIndex.get(slot.index);
        const isMine = mySeatIndex === slot.index;
        return (
          <MeetingChair3D
            key={slot.index}
            slot={slot}
            occupantName={occ ? occ.displayName : null}
            isMine={isMine}
            hideHtmlOverlays={hideHtmlOverlays}
            onClickSit={() => {
              onMovePosition([slot.x, slot.z], slot.index);
            }}
          />
        );
      })}

      {/* Corner Potted Plants */}
      {[
        [-spec.roomWidth / 2 + 1.15, spec.northWallZ + 1.2],
        [spec.roomWidth / 2 - 1.15, spec.northWallZ + 1.2],
      ].map(([px, pz], i) => (
        <group key={i} position={[px, 0, pz]}>
          <mesh position={[0, 0.28, 0]} castShadow>
            <cylinderGeometry args={[0.32, 0.24, 0.56, 12]} />
            <meshStandardMaterial color="#e2e8f0" />
          </mesh>
          <mesh position={[0, 0.88, 0]} castShadow>
            <dodecahedronGeometry args={[0.48]} />
            <meshStandardMaterial color="#16a34a" roughness={0.75} />
          </mesh>
        </group>
      ))}

      {/* Attendees Seated on Clicked Conference Chairs with Overhead Translucent Mic Status */}
      {attendees.map((peer, fallbackIdx) => {
        const isSelf = peer.memberId === currentMember.id;
        const mem = memberById.get(peer.memberId);

        const seatIdx = isSelf ? mySeatIndex : peer.meetingSeatIndex ?? null;
        const resolvedChair =
          seatIdx !== null && seatIdx >= 0 && seatIdx < spec.chairs.length
            ? spec.chairs[seatIdx]
            : spec.chairs[fallbackIdx % spec.chairs.length];

        const isMicOpen = Boolean(peer.inMeetingAudio && !peer.meetingMuted);

        return (
          <AvatarMesh3D
            key={peer.memberId}
            x={resolvedChair.x}
            z={resolvedChair.z}
            fixedRotationY={resolvedChair.rotY}
            displayName={peer.displayName}
            role={mem?.role ?? peer.role}
            jobTitle={mem?.job_title || peer.jobTitle}
            outfitColor={
              isSelf
                ? myOutfitColor || currentMember.outfit_color || "#3b82f6"
                : peer.outfitColor || mem?.outfit_color || "#3b82f6"
            }
            statusNote={peer.statusNote || "開會中"}
            isDnd={peer.isDnd}
            isSelf={isSelf}
            hideHtmlOverlays={hideHtmlOverlays}
            showMicStatus
            isMicOpen={isMicOpen}
            onClick={!isSelf && mem ? () => onClickColleague(mem) : undefined}
          />
        );
      })}

      <OrbitControls
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI / 2.2}
        minPolarAngle={0.35}
        minDistance={6}
        maxDistance={28}
        target={[0, 0.8, spec.tableCenterZ - 0.6]}
      />
    </>
  );
}

export function MeetingRoomScene3D(props: MeetingRoomScene3DProps) {
  const cap = props.room.capacity ?? 7;
  const camZ = Math.max(11.5, 9 + cap * 0.45);
  return (
    <div className="relative z-0 h-full w-full isolate">
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ position: [0, 10.5, camZ], fov: 44 }}
      >
        <MeetingRoomWorld {...props} />
      </Canvas>
    </div>
  );
}
