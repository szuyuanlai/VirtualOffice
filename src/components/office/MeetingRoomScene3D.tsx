"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, ThreeEvent, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  computeMeetingRoomLayout,
  type MeetingChairSlot,
} from "@/lib/office-layout";
import { getDeskPalette, getWallPalette } from "@/lib/office-theme";
import { buildFloorTexture } from "@/lib/office-theme-3d";
import { AvatarMesh3D } from "./AvatarMesh3D";
import type {
  DeskTheme,
  FloorStyle,
  MeetingRoom,
  PresenceUserState,
  WallColor,
  WorkspaceMember,
} from "@/types/database";

export interface MeetingRoomScene3DProps {
  room: MeetingRoom;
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
      "點擊任一空椅子即可入座 · 點擊左側「離開會議室」大門可退出會議",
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
    ctx.fillText("EXIT DOOR · 點擊或走近離開", 262, 112);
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

  return (
    <group
      position={pos}
      rotation={[0, Math.PI / 2, 0]}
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
      {/* Floor welcome/exit mat */}
      <mesh position={[0, 0.025, 0.85]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[2.6, 1.3]} />
        <meshStandardMaterial
          color={hovered ? "#38bdf8" : "#0ea5e9"}
          transparent
          opacity={hovered ? 0.35 : 0.22}
        />
      </mesh>

      {/* Architectural Frame matching Entrance Door */}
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

function MeetingRoomWorld({
  room,
  floorStyle = "light_tile",
  wallColor = "pure_white",
  deskTheme = "natural_oak",
  currentMember,
  myOutfitColor,
  mySeatIndex,
  myPosition,
  teleportSeq,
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
  const wallPalette = useMemo(() => getWallPalette(wallColor), [wallColor]);
  const deskPalette = useMemo(() => getDeskPalette(deskTheme), [deskTheme]);

  const [floorTex, setFloorTex] = useState<THREE.CanvasTexture | null>(null);
  useEffect(() => {
    const tex = buildFloorTexture(
      floorStyle,
      Math.round(spec.roomWidth / 2.2),
      Math.round(spec.roomDepth / 2.2)
    );
    setFloorTex(tex);
    return () => tex.dispose();
  }, [floorStyle, spec.roomDepth, spec.roomWidth]);

  const myPosRef = useRef<[number, number]>(myPosition);
  const targetPosRef = useRef<[number, number] | null>(null);
  const lastBroadcastPosRef = useRef<[number, number]>(myPosition);
  const keysRef = useRef<Set<string>>(new Set());
  const doorProximityArmedRef = useRef(true);
  const [clickMarker, setClickMarker] = useState<[number, number] | null>(null);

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

  const clampRoomPos = (x: number, z: number): [number, number] => [
    Math.max(-spec.roomWidth / 2 + 0.9, Math.min(spec.roomWidth / 2 - 0.9, x)),
    Math.max(spec.northWallZ + 1.1, Math.min(spec.southWallZ - 0.9, z)),
  ];

  useFrame((_, delta) => {
    const speed = 5.2;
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
      [x, z] = clampRoomPos(x, z);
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
        [x, z] = clampRoomPos(x, z);
        moved = true;
      }
    }

    if (moved) {
      myPosRef.current = [x, z];
      const [lx, lz] = lastBroadcastPosRef.current;
      if (Math.hypot(x - lx, z - lz) > 0.08 || !targetPosRef.current) {
        lastBroadcastPosRef.current = [x, z];
        onMovePosition([x, z], null);
      }

      // Check proximity to Left-Wall Exit Door (with hysteresis)
      const [dxDoor, dzDoor] = spec.exitDoor.triggerPos;
      const distToDoor = Math.hypot(x - dxDoor, z - dzDoor);
      if (distToDoor < 1.75 && doorProximityArmedRef.current && !hideHtmlOverlays) {
        doorProximityArmedRef.current = false;
        targetPosRef.current = null;
        setClickMarker(null);
        onRequestLeaveMeeting();
      } else if (distToDoor > 2.65) {
        doorProximityArmedRef.current = true;
      }
    }
  });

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

  function handleFloorClick(e: ThreeEvent<MouseEvent>) {
    e.stopPropagation();
    const clamped = clampRoomPos(e.point.x, e.point.z);
    targetPosRef.current = clamped;
    setClickMarker(clamped);
  }

  return (
    <>
      <color attach="background" args={[wallPalette.bgHex]} />
      <hemisphereLight args={["#ffffff", "#cbd5e1", 0.95]} />
      <ambientLight intensity={0.45} />
      <directionalLight
        position={[8, 17, 10]}
        intensity={1.08}
        castShadow
        shadow-bias={-0.0004}
        shadow-mapSize={[2048, 2048]}
      />

      {/* Dynamic Independent Conference Room Floor */}
      <mesh
        position={[0, 0, spec.roomCenterZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
        onClick={handleFloorClick}
      >
        <planeGeometry args={[spec.roomWidth, spec.roomDepth]} />
        {floorTex ? (
          <meshStandardMaterial map={floorTex} roughness={0.82} />
        ) : (
          <meshStandardMaterial color="#e8eef6" roughness={0.85} />
        )}
      </mesh>
      {/* Conference table carpet pad */}
      <mesh
        position={[0, 0.015, spec.tableCenterZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[7.4, spec.tableLength + 3.2]} />
        <meshStandardMaterial color="#dce6f4" roughness={0.92} transparent opacity={0.72} />
      </mesh>

      {/* Architectural Walls (colored by Workspace wall_color) */}
      {/* North Projection Wall */}
      <mesh position={[0, 2.35, spec.northWallZ - 0.12]} receiveShadow>
        <boxGeometry args={[spec.roomWidth + 0.5, 4.7, 0.25]} />
        <meshStandardMaterial color={wallPalette.mainHex} roughness={0.85} />
      </mesh>
      {/* West (Left) Wall hosting the Exit Door */}
      <mesh
        position={[-spec.roomWidth / 2 - 0.12, 2.0, spec.roomCenterZ]}
        receiveShadow
      >
        <boxGeometry args={[0.25, 4.0, spec.roomDepth + 0.3]} />
        <meshStandardMaterial color={wallPalette.sideHex} roughness={0.85} />
      </mesh>
      {/* East (Right) Wall */}
      <mesh
        position={[spec.roomWidth / 2 + 0.12, 1.5, spec.roomCenterZ]}
        receiveShadow
      >
        <boxGeometry args={[0.25, 3.0, spec.roomDepth + 0.3]} />
        <meshStandardMaterial color={wallPalette.sideHex} roughness={0.85} />
      </mesh>

      {/* Left-Wall Matching 3D Exit Door */}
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

      {/* Dynamic-Length Executive Conference Table */}
      <group position={[0, 0, spec.tableCenterZ]}>
        <mesh position={[0, 0.78, 0]} castShadow receiveShadow>
          <boxGeometry args={[spec.tableWidth, 0.12, spec.tableLength]} />
          <meshStandardMaterial
            color={deskPalette.managerHex}
            roughness={0.38}
          />
        </mesh>
        {/* Center Cable Management Inlay Strip */}
        <mesh position={[0, 0.845, 0]}>
          <boxGeometry args={[0.92, 0.015, Math.max(2.0, spec.tableLength - 1.1)]} />
          <meshStandardMaterial color={deskPalette.ownerHex} roughness={0.5} />
        </mesh>
        {/* Dynamic Pedestal Supports */}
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
              targetPosRef.current = null;
              setClickMarker(null);
              myPosRef.current = [slot.x, slot.z];
              lastBroadcastPosRef.current = [slot.x, slot.z];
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

      {/* Floor Click Target Ripple */}
      {clickMarker && (
        <mesh
          position={[clickMarker[0], 0.04, clickMarker[1]]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[0.25, 0.42, 24]} />
          <meshBasicMaterial color="#0ea5e9" transparent opacity={0.8} />
        </mesh>
      )}

      {/* Attendees (Seated at Clicked Chairs or Walking) with Overhead Translucent Mic Status */}
      {attendees.map((peer, fallbackIdx) => {
        const isSelf = peer.memberId === currentMember.id;
        const mem = memberById.get(peer.memberId);

        const seatIdx = isSelf ? mySeatIndex : peer.meetingSeatIndex ?? null;
        const seatedChair =
          seatIdx !== null && seatIdx >= 0 && seatIdx < spec.chairs.length
            ? spec.chairs[seatIdx]
            : null;

        let ax: number;
        let az: number;
        let fixedRot: number | undefined;

        if (seatedChair) {
          ax = seatedChair.x;
          az = seatedChair.z;
          fixedRot = seatedChair.rotY;
        } else if (isSelf) {
          ax = myPosition[0];
          az = myPosition[1];
          fixedRot = undefined;
        } else if (
          peer.zone === "meeting_room" &&
          Math.abs(peer.x) <= spec.roomWidth / 2 &&
          peer.z >= spec.northWallZ &&
          peer.z <= spec.southWallZ
        ) {
          ax = peer.x;
          az = peer.z;
          fixedRot = undefined;
        } else {
          const fallbackSlot = spec.chairs[fallbackIdx % spec.chairs.length];
          ax = fallbackSlot.x;
          az = fallbackSlot.z;
          fixedRot = fallbackSlot.rotY;
        }

        const isMicOpen = Boolean(peer.inMeetingAudio && !peer.meetingMuted);

        return (
          <AvatarMesh3D
            key={peer.memberId}
            x={ax}
            z={az}
            fixedRotationY={fixedRot}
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
