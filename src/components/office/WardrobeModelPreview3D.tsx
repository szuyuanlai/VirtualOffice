"use client";

import React, {
  Component,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, useAnimations, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  ANIM_NONE_SENTINEL,
  resolveEffectiveAvatarClips,
} from "@/lib/glb-inspector";
import { computeVisibleAvatarBounds } from "./CustomAvatarMesh";
import { StudioEnvironment } from "./StudioEnvironment";

interface WardrobeModelPreview3DProps {
  url: string;
  previewMode: "idle" | "move";
  idleAnimName: string | null;
  moveAnimName: string | null;
  onAnimationsLoaded: (clipNames: string[]) => void;
  onLoadError?: (message: string) => void;
}

function PreviewActor({
  url,
  previewMode,
  idleAnimName,
  moveAnimName,
  onAnimationsLoaded,
}: Omit<WardrobeModelPreview3DProps, "onLoadError">) {
  const { scene, animations } = useGLTF(url);
  const groupRef = useRef<THREE.Group | null>(null);

  // Extract deduplicated clip name list directly from useGLTF animations
  const clipNames = useMemo(
    () => Array.from(new Set(animations.map((clip) => clip.name).filter(Boolean))),
    [animations]
  );

  const onLoadedRef = useRef(onAnimationsLoaded);
  onLoadedRef.current = onAnimationsLoaded;

  useEffect(() => {
    onLoadedRef.current(clipNames);
  }, [clipNames, url]);

  const { clonedScene, scale, offset } = useMemo(() => {
    const clone = SkeletonUtils.clone(scene);
    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        child.frustumCulled = false;
      }
    });

    const box = computeVisibleAvatarBounds(clone);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    const safeY = size.y > 0.0001 ? size.y : 1;
    const maxXZ = Math.max(size.x, size.z);
    const safeXZ = maxXZ > 0.0001 ? maxXZ : 1;
    const s = Math.min(1.72 / safeY, 1.45 / safeXZ);

    return {
      clonedScene: clone,
      scale: s,
      offset: [-center.x * s, -box.min.y * s, -center.z * s] as [
        number,
        number,
        number
      ],
    };
  }, [scene]);

  const { actions } = useAnimations(animations, groupRef);

  // Live preview of the user's currently chosen Idle or Move animation
  useEffect(() => {
    Object.values(actions).forEach((act) => act?.stop());

    const { idleClip, moveClip } = resolveEffectiveAvatarClips(
      clipNames,
      idleAnimName,
      moveAnimName
    );

    const targetName = previewMode === "move" ? moveClip : idleClip;

    if (targetName && actions[targetName]) {
      const act = actions[targetName]!;
      act.paused = false;
      act.reset().fadeIn(0.15).play();
    } else if (
      previewMode === "idle" &&
      idleAnimName === ANIM_NONE_SENTINEL &&
      moveClip &&
      actions[moveClip]
    ) {
      // Static standing pose at frame 0 when Idle is explicitly set to None
      const act = actions[moveClip]!;
      act.reset().play();
      act.paused = true;
    }

    return () => {
      Object.values(actions).forEach((act) => act?.stop());
    };
  }, [actions, clipNames, idleAnimName, moveAnimName, previewMode]);

  return (
    <group ref={groupRef} position={[0, -0.82, 0]}>
      <primitive object={clonedScene} scale={scale} position={offset} />
    </group>
  );
}

class PreviewErrorBoundary extends Component<
  { resetKey: string; onError?: (msg: string) => void; children: ReactNode },
  { failed: boolean }
> {
  constructor(props: {
    resetKey: string;
    onError?: (msg: string) => void;
    children: ReactNode;
  }) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError?.("無法載入此 3D 模型預覽，請確認檔案未損壞");
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.failed) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="flex h-full w-full items-center justify-center text-[11px] text-rose-300">
          模型載入失敗
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Interactive mini 3D model viewer inside WardrobeModal.
 * Uses `useGLTF` to extract all animation clip names and live-preview Idle / Move poses.
 */
export function WardrobeModelPreview3D({
  url,
  previewMode,
  idleAnimName,
  moveAnimName,
  onAnimationsLoaded,
  onLoadError,
}: WardrobeModelPreview3DProps) {
  return (
    <div className="h-full w-full overflow-hidden rounded-2xl bg-gradient-to-b from-slate-800 via-slate-900 to-slate-950">
      <PreviewErrorBoundary resetKey={url} onError={onLoadError}>
        <Canvas
          dpr={[1, 1.5]}
          camera={{ position: [0, 0.35, 3.1], fov: 38 }}
        >
          <color attach="background" args={["#0f172a"]} />
          <StudioEnvironment />
          <hemisphereLight args={["#ffffff", "#94a3b8", 1.1]} />
          <directionalLight position={[3, 6, 5]} intensity={1.25} />
          <mesh
            position={[0, -0.83, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <circleGeometry args={[0.85, 28]} />
            <meshStandardMaterial
              color="#334155"
              roughness={0.85}
              metalness={0.05}
            />
          </mesh>
          <Suspense fallback={null}>
            <PreviewActor
              key={url}
              url={url}
              previewMode={previewMode}
              idleAnimName={idleAnimName}
              moveAnimName={moveAnimName}
              onAnimationsLoaded={onAnimationsLoaded}
            />
          </Suspense>
          <OrbitControls
            enablePan={false}
            enableZoom={false}
            minPolarAngle={Math.PI / 3}
            maxPolarAngle={Math.PI / 1.9}
            target={[0, 0, 0]}
          />
        </Canvas>
      </PreviewErrorBoundary>
    </div>
  );
}
