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
import {
  CUSTOM_AVATAR_TARGET_HEIGHT,
  clampModelYOffset,
  measureSkinnedAvatarBoundsRelativeTo,
} from "./CustomAvatarMesh";
import { StudioEnvironment } from "./StudioEnvironment";

const PREVIEW_TARGET_HEIGHT = 1.72;
const PREVIEW_MAX_WIDTH = 1.45;
const PREVIEW_OFFSET_SCALE = PREVIEW_TARGET_HEIGHT / CUSTOM_AVATAR_TARGET_HEIGHT;

interface WardrobeModelPreview3DProps {
  url: string;
  previewMode: "idle" | "move";
  idleAnimName: string | null;
  moveAnimName: string | null;
  modelYOffset?: number | null;
  onAnimationsLoaded: (clipNames: string[]) => void;
  onLoadError?: (message: string) => void;
}

function PreviewActor({
  url,
  previewMode,
  idleAnimName,
  moveAnimName,
  modelYOffset = 0,
  onAnimationsLoaded,
}: Omit<WardrobeModelPreview3DProps, "onLoadError">) {
  const { scene, animations } = useGLTF(url);
  const outerRef = useRef<THREE.Group | null>(null);
  const innerRef = useRef<THREE.Group | null>(null);

  const scaledUserYOffset =
    clampModelYOffset(modelYOffset) * PREVIEW_OFFSET_SCALE;

  // Extract deduplicated clip name list directly from useGLTF animations
  const clipNames = useMemo(
    () =>
      Array.from(new Set(animations.map((clip) => clip.name).filter(Boolean))),
    [animations]
  );

  const onLoadedRef = useRef(onAnimationsLoaded);
  onLoadedRef.current = onAnimationsLoaded;

  useEffect(() => {
    onLoadedRef.current(clipNames);
  }, [clipNames, url]);

  const { clonedScene, scale, xOffset, zOffset, initialAutoY } = useMemo(() => {
    const clone = SkeletonUtils.clone(scene);
    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        child.frustumCulled = false;
      }
    });

    const rawOuter = new THREE.Group();
    rawOuter.add(clone);
    const rawBox = measureSkinnedAvatarBoundsRelativeTo(clone, rawOuter);
    rawOuter.remove(clone);

    const rawSize = rawBox.isEmpty()
      ? new THREE.Vector3(1, 1, 1)
      : rawBox.getSize(new THREE.Vector3());

    const safeY = rawSize.y > 0.0001 ? rawSize.y : 1;
    const maxXZ = Math.max(rawSize.x, rawSize.z);
    const safeXZ = maxXZ > 0.0001 ? maxXZ : 1;
    const s = Math.min(PREVIEW_TARGET_HEIGHT / safeY, PREVIEW_MAX_WIDTH / safeXZ);

    // Measure post-scale visible skinned vertices cleanly inside Dual-Group
    const measureOuter = new THREE.Group();
    const measureInner = new THREE.Group();
    measureInner.scale.setScalar(s);
    measureInner.add(clone);
    measureOuter.add(measureInner);

    const scaledBox = measureSkinnedAvatarBoundsRelativeTo(clone, measureOuter);
    measureInner.remove(clone);

    const scaledCenter = scaledBox.isEmpty()
      ? new THREE.Vector3(0, 0, 0)
      : scaledBox.getCenter(new THREE.Vector3());

    const driftLimit = 0.5 * PREVIEW_OFFSET_SCALE;
    const rx = Math.abs(scaledCenter.x) > driftLimit ? -scaledCenter.x : 0;
    const rz = Math.abs(scaledCenter.z) > driftLimit ? -scaledCenter.z : 0;
    const rawMinY = scaledBox.isEmpty() ? 0 : scaledBox.min.y;
    const autoY =
      Number.isFinite(rawMinY) && Math.abs(rawMinY) <= PREVIEW_TARGET_HEIGHT * 2.5
        ? -rawMinY
        : 0;

    return {
      clonedScene: clone,
      scale: s,
      xOffset: rx,
      zOffset: rz,
      initialAutoY: autoY,
    };
  }, [scene]);

  const autoYRef = useRef<number>(initialAutoY);
  const userYRef = useRef<number>(scaledUserYOffset);
  userYRef.current = scaledUserYOffset;

  const applyInnerPos = useCallback(() => {
    const innerGrp = innerRef.current;
    if (!innerGrp) return;
    innerGrp.position.set(
      xOffset,
      autoYRef.current + userYRef.current,
      zOffset
    );
    innerGrp.updateMatrixWorld(true);
  }, [xOffset, zOffset]);

  useLayoutEffect(() => {
    autoYRef.current = initialAutoY;
    applyInnerPos();
  }, [applyInnerPos, initialAutoY]);

  useLayoutEffect(() => {
    userYRef.current = scaledUserYOffset;
    applyInnerPos();
  }, [applyInnerPos, scaledUserYOffset]);

  const recalibratePreviewGround = useCallback(() => {
    const outerGrp = outerRef.current;
    const innerGrp = innerRef.current;
    if (!outerGrp || !innerGrp) return;

    const liveBox = measureSkinnedAvatarBoundsRelativeTo(clonedScene, outerGrp);
    if (liveBox.isEmpty() || !Number.isFinite(liveBox.min.y)) return;

    const trueMinY = liveBox.min.y - innerGrp.position.y;
    if (
      Number.isFinite(trueMinY) &&
      Math.abs(trueMinY) <= PREVIEW_TARGET_HEIGHT * 2.5
    ) {
      autoYRef.current = -trueMinY;
    } else {
      autoYRef.current = 0;
    }
    applyInnerPos();
  }, [applyInnerPos, clonedScene]);

  const { actions } = useAnimations(animations, innerRef);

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
    <group ref={outerRef} position={[0, -0.82, 0]}>
      <group ref={innerRef} scale={scale}>
        <primitive object={clonedScene} />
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
 * Uses `useGLTF` to extract all animation clip names and live-preview Idle / Move poses & vertical fine-tuning.
 */
export function WardrobeModelPreview3D({
  url,
  previewMode,
  idleAnimName,
  moveAnimName,
  modelYOffset = 0,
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
          <mesh position={[0, -0.83, 0]} rotation={[-Math.PI / 2, 0, 0]}>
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
              modelYOffset={modelYOffset}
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
