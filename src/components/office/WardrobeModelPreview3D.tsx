"use client";

import React, {
  Component,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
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
  const pedestalRef = useRef<THREE.Group | null>(null);
  const groundRef = useRef<THREE.Group | null>(null);
  const animRootRef = useRef<THREE.Group | null>(null);
  const tmpPedestalPosRef = useRef(new THREE.Vector3());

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

  const { clonedScene, scale, initialOffset } = useMemo(() => {
    const clone = SkeletonUtils.clone(scene);
    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        child.frustumCulled = false;
      }
    });

    const rawBox = computeVisibleAvatarBounds(clone);
    const rawSize = rawBox.getSize(new THREE.Vector3());

    const safeY = rawSize.y > 0.0001 ? rawSize.y : 1;
    const maxXZ = Math.max(rawSize.x, rawSize.z);
    const safeXZ = maxXZ > 0.0001 ? maxXZ : 1;
    const s = Math.min(1.72 / safeY, 1.45 / safeXZ);

    // Measure post-scale visible sole min.y cleanly without mutating clone's native GLTF transforms
    const measureGroup = new THREE.Group();
    measureGroup.scale.setScalar(s);
    measureGroup.add(clone);
    measureGroup.updateMatrixWorld(true);

    const scaledBox = computeVisibleAvatarBounds(measureGroup);
    const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
    measureGroup.remove(clone);

    return {
      clonedScene: clone,
      scale: s,
      initialOffset: [-scaledCenter.x, -scaledBox.min.y, -scaledCenter.z] as [
        number,
        number,
        number
      ],
    };
  }, [scene]);

  useLayoutEffect(() => {
    const groundGrp = groundRef.current;
    if (groundGrp) {
      groundGrp.position.set(
        initialOffset[0],
        initialOffset[1],
        initialOffset[2]
      );
      groundGrp.updateMatrixWorld(true);
    }
  }, [initialOffset]);

  const recalibratePreviewGround = useCallback(() => {
    const pedestalGrp = pedestalRef.current;
    const groundGrp = groundRef.current;
    const animGrp = animRootRef.current;
    if (!pedestalGrp || !groundGrp || !animGrp) return;

    pedestalGrp.updateMatrixWorld(true);
    const liveBox = computeVisibleAvatarBounds(animGrp);
    if (liveBox.isEmpty() || !Number.isFinite(liveBox.min.y)) return;

    const pedestalY = pedestalGrp.getWorldPosition(tmpPedestalPosRef.current).y;
    const soleDeltaY = liveBox.min.y - pedestalY;
    if (Math.abs(soleDeltaY) > 0.002) {
      groundGrp.position.y -= soleDeltaY;
      groundGrp.updateMatrixWorld(true);
    }
  }, []);

  const { actions } = useAnimations(animations, animRootRef);

  // Live preview of the user's currently chosen Idle or Move animation + post-animation ground calibration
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

    const raf1 = requestAnimationFrame(() => recalibratePreviewGround());
    let raf2: number | null = null;
    const timer = setTimeout(() => {
      raf2 = requestAnimationFrame(() => recalibratePreviewGround());
    }, 200);

    return () => {
      cancelAnimationFrame(raf1);
      if (raf2 !== null) cancelAnimationFrame(raf2);
      clearTimeout(timer);
      Object.values(actions).forEach((act) => act?.stop());
    };
  }, [
    actions,
    clipNames,
    idleAnimName,
    moveAnimName,
    previewMode,
    recalibratePreviewGround,
  ]);

  return (
    <group ref={pedestalRef} position={[0, -0.82, 0]}>
      <group ref={groundRef}>
        <group ref={animRootRef} scale={scale}>
          <primitive object={clonedScene} />
        </group>
      </group>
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
