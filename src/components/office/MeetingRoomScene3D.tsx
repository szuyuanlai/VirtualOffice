"use client";

import { useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { AvatarMesh3D } from "./AvatarMesh3D";
import type {
  MeetingRoom,
  PresenceUserState,
  WorkspaceMember,
} from "@/types/database";

interface MeetingRoomScene3DProps {
  room: MeetingRoom;
  currentMember: WorkspaceMember;
  myOutfitColor: string;
  attendees: PresenceUserState[];
  activeMembers: WorkspaceMember[];
  activeProjectionStream: MediaStream | null;
  hideHtmlOverlays: boolean;
  onClickColleague: (member: WorkspaceMember) => void;
}

function buildStandbyScreenTexture(roomName: string): THREE.CanvasTexture {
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
    ctx.font = 'bold 26px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("VIRTUAL PROJECTION SCREEN", 512, 190);

    ctx.fillStyle = "#ffffff";
    ctx.font = 'bold 58px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(roomName, 512, 275);

    ctx.fillStyle = "#94a3b8";
    ctx.font = '24px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText("點擊左側「虛擬投影幕：分享螢幕／簡報」即可即時投放畫面", 512, 355);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function RoomProjectionWall({
  roomName,
  stream,
}: {
  roomName: string;
  stream: MediaStream | null;
}) {
  const [videoTexture, setVideoTexture] = useState<THREE.VideoTexture | null>(
    null
  );
  const [standbyTexture, setStandbyTexture] =
    useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = buildStandbyScreenTexture(roomName);
    setStandbyTexture(tex);
    return () => {
      tex.dispose();
    };
  }, [roomName]);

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
    <group position={[0, 2.55, -6.3]}>
      <mesh castShadow>
        <boxGeometry args={[7.4, 4.1, 0.16]} />
        <meshStandardMaterial color="#0f172a" roughness={0.35} metalness={0.45} />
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

// Conference seat slots around the long conference table
const CONFERENCE_SLOTS: { pos: [number, number]; rotY: number }[] = [
  { pos: [-2.6, -1.6], rotY: Math.PI / 2 },
  { pos: [2.6, -1.6], rotY: -Math.PI / 2 },
  { pos: [-2.6, 0.2], rotY: Math.PI / 2 },
  { pos: [2.6, 0.2], rotY: -Math.PI / 2 },
  { pos: [-2.6, 2.0], rotY: Math.PI / 2 },
  { pos: [2.6, 2.0], rotY: -Math.PI / 2 },
  { pos: [0, 3.55], rotY: Math.PI },
  { pos: [-1.4, 3.55], rotY: Math.PI },
  { pos: [1.4, 3.55], rotY: Math.PI },
];

function MeetingRoomWorld({
  room,
  currentMember,
  myOutfitColor,
  attendees,
  activeMembers,
  activeProjectionStream,
  hideHtmlOverlays,
  onClickColleague,
}: MeetingRoomScene3DProps) {
  const memberById = useMemo(() => {
    const map = new Map<string, WorkspaceMember>();
    activeMembers.forEach((m) => map.set(m.id, m));
    return map;
  }, [activeMembers]);

  // Ensure current user is always seated in the room even while Presence syncs
  const displayList = useMemo(() => {
    const hasSelf = attendees.some((a) => a.memberId === currentMember.id);
    if (hasSelf) return attendees;
    const selfStub: PresenceUserState = {
      memberId: currentMember.id,
      userId: currentMember.user_id,
      displayName: currentMember.display_name,
      avatarUrl: currentMember.profiles?.avatar_url ?? null,
      avatarColor: currentMember.profiles?.avatar_color ?? "#6366f1",
      outfitColor: myOutfitColor || currentMember.outfit_color || "#3b82f6",
      jobTitle: currentMember.job_title ?? "",
      department: currentMember.department ?? "綜合部",
      role: currentMember.role,
      seatId: currentMember.seat_id,
      x: 0,
      z: 0,
      zone: "meeting_room",
      activeMeetingRoomId: room.id,
      status: "away",
      statusNote: "開會中",
      isDnd: currentMember.is_dnd,
      inMeetingAudio: false,
      isSharingScreen: false,
      updatedAt: Date.now(),
    };
    return [selfStub, ...attendees];
  }, [attendees, currentMember, myOutfitColor, room.id]);

  return (
    <>
      <color attach="background" args={["#f1f5f9"]} />
      <hemisphereLight args={["#ffffff", "#cbd5e1", 0.95]} />
      <ambientLight intensity={0.45} />
      <directionalLight
        position={[8, 16, 10]}
        intensity={1.05}
        castShadow
        shadow-bias={-0.0004}
        shadow-mapSize={[2048, 2048]}
      />

      {/* Independent Conference Room Floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[15, 13]} />
        <meshStandardMaterial color="#e8eef6" roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.015, 0.3]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[8.5, 9.2]} />
        <meshStandardMaterial color="#dce6f4" roughness={0.92} />
      </mesh>

      {/* Architectural White Walls */}
      <mesh position={[0, 2.3, -6.5]} receiveShadow>
        <boxGeometry args={[15.4, 4.6, 0.25]} />
        <meshStandardMaterial color="#ffffff" roughness={0.85} />
      </mesh>
      <mesh position={[-7.5, 1.4, 0]} receiveShadow>
        <boxGeometry args={[0.25, 2.8, 13.2]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.85} />
      </mesh>
      <mesh position={[7.5, 1.4, 0]} receiveShadow>
        <boxGeometry args={[0.25, 2.8, 13.2]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.85} />
      </mesh>

      {/* Large Wall-Mounted Virtual Projection Screen */}
      <RoomProjectionWall roomName={room.name} stream={activeProjectionStream} />

      {/* Executive Conference Table */}
      <group position={[0, 0, 0.3]}>
        <mesh position={[0, 0.78, 0]} castShadow receiveShadow>
          <boxGeometry args={[3.4, 0.12, 6.2]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.35} />
        </mesh>
        {/* Warm Oak Inlay Strip */}
        <mesh position={[0, 0.845, 0]}>
          <boxGeometry args={[1.1, 0.015, 5.2]} />
          <meshStandardMaterial color="#d4a373" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.39, -2.0]} castShadow>
          <boxGeometry args={[1.7, 0.76, 0.32]} />
          <meshStandardMaterial color="#334155" />
        </mesh>
        <mesh position={[0, 0.39, 2.0]} castShadow>
          <boxGeometry args={[1.7, 0.76, 0.32]} />
          <meshStandardMaterial color="#334155" />
        </mesh>
      </group>

      {/* Conference Chairs */}
      {CONFERENCE_SLOTS.slice(0, 7).map((slot, idx) => (
        <group
          key={idx}
          position={[slot.pos[0], 0, slot.pos[1]]}
          rotation={[0, slot.rotY, 0]}
        >
          <mesh position={[0, 0.45, 0]} castShadow>
            <cylinderGeometry args={[0.3, 0.3, 0.08, 16]} />
            <meshStandardMaterial color="#475569" roughness={0.55} />
          </mesh>
          <mesh position={[0, 0.22, 0]}>
            <cylinderGeometry args={[0.045, 0.045, 0.42, 8]} />
            <meshStandardMaterial color="#1e293b" />
          </mesh>
          <mesh position={[0, 0.75, -0.25]} castShadow>
            <boxGeometry args={[0.5, 0.52, 0.08]} />
            <meshStandardMaterial color="#475569" roughness={0.55} />
          </mesh>
        </group>
      ))}

      {/* Decorative Potted Plants in Corners */}
      {[
        [-6.4, -5.4],
        [6.4, -5.4],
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

      {/* Attendees Seated Around the Conference Table */}
      {displayList.map((peer, idx) => {
        const slot = CONFERENCE_SLOTS[idx % CONFERENCE_SLOTS.length];
        const isSelf = peer.memberId === currentMember.id;
        const mem = memberById.get(peer.memberId);
        return (
          <AvatarMesh3D
            key={peer.memberId}
            x={slot.pos[0]}
            z={slot.pos[1]}
            fixedRotationY={slot.rotY}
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
        maxDistance={22}
        target={[0, 0.8, -0.8]}
      />
    </>
  );
}

export function MeetingRoomScene3D(props: MeetingRoomScene3DProps) {
  return (
    <div className="relative z-0 h-full w-full isolate">
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ position: [0, 9.5, 11.5], fov: 44 }}
      >
        <MeetingRoomWorld {...props} />
      </Canvas>
    </div>
  );
}
