"use client";

import { useEffect, useState } from "react";
import type { ThreeEvent } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";
import {
  buildCustomColorFloorTexture,
  buildFloorTexture,
  getFloorFallbackColor,
} from "@/lib/office-theme-3d";
import type { FloorStyle } from "@/types/database";

/**
 * Local procedural Studio PBR Environment Map (zero external HDR network fetches).
 * Provides crisp softbox ambient reflections so MeshStandardMaterials never render black.
 */
export function StudioEnvironment() {
  return (
    <Environment resolution={256} frames={1}>
      <Lightformer
        form="rect"
        intensity={2.2}
        color="#ffffff"
        position={[0, 12, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[28, 28, 1]}
      />
      <Lightformer
        form="rect"
        intensity={1.2}
        color="#f8fafc"
        position={[-14, 6, 4]}
        rotation={[0, Math.PI / 2, 0]}
        scale={[18, 10, 1]}
      />
      <Lightformer
        form="rect"
        intensity={1.1}
        color="#fff7ed"
        position={[14, 6, 4]}
        rotation={[0, -Math.PI / 2, 0]}
        scale={[18, 10, 1]}
      />
      <Lightformer
        form="rect"
        intensity={0.9}
        color="#e0e7ff"
        position={[0, 5, -14]}
        rotation={[0, 0, 0]}
        scale={[22, 10, 1]}
      />
      <Lightformer
        form="rect"
        intensity={0.85}
        color="#f1f5f9"
        position={[0, 5, 14]}
        rotation={[0, Math.PI, 0]}
        scale={[22, 10, 1]}
      />
    </Environment>
  );
}

interface CustomFloorMeshProps {
  floorColor?: string;
  floorStyle?: FloorStyle;
  width: number;
  depth: number;
  position?: [number, number, number];
  onClick?: (e: ThreeEvent<MouseEvent>) => void;
}

/**
 * Bulletproof customizable 3D floor mesh that cleanly rebuilds & remounts its material
 * whenever `floorColor` / `floorStyle` or dimensions change (metalness kept <= 0.05 so any
 * custom color renders bright, crisp, and never turns black).
 */
export function CustomFloorMesh({
  floorColor,
  floorStyle = "light_tile",
  width,
  depth,
  position = [0, 0, 0],
  onClick,
}: CustomFloorMeshProps) {
  const repeatX = Math.max(4, Math.round(width / 2.2));
  const repeatY = Math.max(4, Math.round(depth / 2.2));
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const tex = floorColor
      ? buildCustomColorFloorTexture(floorColor, repeatX, repeatY)
      : buildFloorTexture(floorStyle, repeatX, repeatY);
    setTexture(tex);
    return () => {
      tex.dispose();
    };
  }, [floorColor, floorStyle, repeatX, repeatY]);

  const fallbackColor = floorColor || getFloorFallbackColor(floorStyle);

  return (
    <mesh
      position={position}
      rotation={[-Math.PI / 2, 0, 0]}
      receiveShadow
      onClick={onClick}
    >
      <planeGeometry args={[width, depth]} />
      <meshStandardMaterial
        key={
          texture
            ? `floor-${texture.uuid}`
            : `floor-solid-${floorColor || floorStyle}`
        }
        map={texture ?? undefined}
        color={texture ? "#ffffff" : fallbackColor}
        roughness={0.82}
        metalness={0.04}
      />
    </mesh>
  );
}
