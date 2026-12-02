"use client";

import React, {
  Component,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useFrame } from "@react-three/fiber";
import { useAnimations, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { resolveEffectiveAvatarClips } from "@/lib/glb-inspector";

export const CUSTOM_AVATAR_TARGET_HEIGHT = 1.65;
const CUSTOM_AVATAR_MAX_WIDTH = 1.2;

interface CustomAvatarMeshProps {
  url: string;
  idleAnimName?: string | null;
  moveAnimName?: string | null;
  isMoving?: boolean;
  isSeated?: boolean;
}

/**
 * Renders an uploaded `.glb` custom 3D avatar model with:
 * 1. Independent `SkeletonUtils.clone(scene)` + per-instance `useAnimations(animations, groupRef)`
 * 2. Automatic bounding-box normalization to `TARGET_HEIGHT = 1.65` (max XZ `1.2`), centered on X/Z,
 *    and feet aligned flush on `y = 0`
 * 3. Smart built-in animation state machine (`run/walk` -> `idle` smooth crossfade, single-clip pause/reset,
 *    or gentle vertical bounce for static models) supporting BOTH local and remote players via world-pos delta
 */
export function CustomAvatarMesh({
  url,
  idleAnimName = null,
  moveAnimName = null,
  isMoving = false,
  isSeated = false,
}: CustomAvatarMeshProps) {
  const { scene, animations } = useGLTF(url);

  // Outer group hosts the isolated AnimationMixer target; inner bounceGroup handles static-model walk bob
  const groupRef = useRef<THREE.Group | null>(null);
  const bounceGroupRef = useRef<THREE.Group | null>(null);

  // Deep-clone scene via SkeletonUtils so multiple players using the same `.glb` never share transforms/bones
  const { clonedScene, scale, offset } = useMemo(() => {
    const clone = SkeletonUtils.clone(scene);
    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    clone.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(clone);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    const safeY = size.y > 0.0001 ? size.y : 1;
    const maxXZ = Math.max(size.x, size.z);
    const safeXZ = maxXZ > 0.0001 ? maxXZ : 1;

    const computedScale = Math.min(
      CUSTOM_AVATAR_TARGET_HEIGHT / safeY,
      CUSTOM_AVATAR_MAX_WIDTH / safeXZ
    );

    return {
      clonedScene: clone,
      scale: computedScale,
      offset: [
        -center.x * computedScale,
        -box.min.y * computedScale,
        -center.z * computedScale,
      ] as [number, number, number],
    };
  }, [scene]);

  // Bind independent AnimationMixer to this instance's groupRef
  const { actions, names } = useAnimations(animations, groupRef);

  // Resolve effective Idle & Move clips honoring user-selected Wardrobe overrides (or auto-detection fallback)
  const clipMap = useMemo(
    () => resolveEffectiveAvatarClips(names, idleAnimName, moveAnimName),
    [idleAnimName, moveAnimName, names]
  );

  // Mutable animation & movement tracking refs (zero React re-renders per frame!)
  const prevWorldPosRef = useRef<THREE.Vector3 | null>(null);
  const tmpWorldPosRef = useRef(new THREE.Vector3());
  const lastMoveTimeRef = useRef<number>(0);
  const activeStateRef = useRef<"init" | "moving" | "idle">("init");
  const currentActionNameRef = useRef<string | null>(null);

  // Reset animation machine cleanly when model URL or chosen Idle/Move clip overrides change
  useEffect(() => {
    Object.values(actions).forEach((act) => {
      act?.stop();
    });
    activeStateRef.current = "init";
    currentActionNameRef.current = null;
    prevWorldPosRef.current = null;

    return () => {
      Object.values(actions).forEach((act) => {
        act?.stop();
      });
    };
  }, [actions, clipMap.idleClip, clipMap.moveClip, url]);

  useFrame((state, delta) => {
    const grp = groupRef.current;
    if (!grp) return;

    // 1. Measure real world-space travel distance since previous frame (works seamlessly for remote peers too!)
    const currentPos = grp.getWorldPosition(tmpWorldPosRef.current);
    let deltaDist = 0;
    if (prevWorldPosRef.current) {
      deltaDist = currentPos.distanceTo(prevWorldPosRef.current);
      prevWorldPosRef.current.copy(currentPos);
    } else {
      prevWorldPosRef.current = currentPos.clone();
    }

    const now = state.clock.elapsedTime;
    const rawMoving = (isMoving || deltaDist > 0.005) && !isSeated;
    if (rawMoving) {
      lastMoveTimeRef.current = now;
    }
    // Brief 0.14s grace window absorbs remote Presence 90ms network throttle without animation stutter
    const activeMoving =
      !isSeated && (rawMoving || now - lastMoveTimeRef.current < 0.14);

    const { moveClip, idleClip } = clipMap;
    const nextState: "moving" | "idle" = activeMoving ? "moving" : "idle";

    // 2. Animation State Machine
    if (moveClip && idleClip) {
      // Case A: Both moveClip & idleClip exist -> smooth 0.2s cross-fade
      const targetName = activeMoving ? moveClip : idleClip;
      if (
        activeStateRef.current !== nextState ||
        currentActionNameRef.current !== targetName
      ) {
        const prevName = currentActionNameRef.current;
        const prevAction = prevName ? actions[prevName] : null;
        const nextAction = actions[targetName];
        if (prevAction && prevAction !== nextAction) {
          prevAction.fadeOut(0.2);
        }
        if (nextAction) {
          if (prevAction !== nextAction || !nextAction.isRunning()) {
            nextAction.paused = false;
            nextAction.reset().fadeIn(0.2).play();
          } else {
            nextAction.paused = false;
          }
        }
        currentActionNameRef.current = targetName;
        activeStateRef.current = nextState;
      }
    } else if (moveClip) {
      // Case B: Only moveClip exists (no idleClip) -> play while moving; pause & reset to frame 0 when stopped
      const moveAction = actions[moveClip];
      if (moveAction && activeStateRef.current !== nextState) {
        if (activeMoving) {
          moveAction.paused = false;
          if (!moveAction.isRunning()) {
            moveAction.reset().fadeIn(0.15).play();
          } else {
            moveAction.play();
          }
        } else {
          moveAction.reset().play();
          moveAction.paused = true;
        }
        currentActionNameRef.current = moveClip;
        activeStateRef.current = nextState;
      }
    } else if (idleClip) {
      // Case C: Only idleClip exists -> loop idle gently + subtle walk bounce when moving
      const idleAction = actions[idleClip];
      if (idleAction && activeStateRef.current === "init") {
        idleAction.paused = false;
        idleAction.reset().fadeIn(0.2).play();
        currentActionNameRef.current = idleClip;
        activeStateRef.current = nextState;
      }
    }

    // 3. Static model (or idle-only model) subtle vertical walk bounce while moving
    const bounceGrp = bounceGroupRef.current;
    if (bounceGrp) {
      const needsBounce = animations.length === 0 || !moveClip;
      const targetBounceY =
        needsBounce && activeMoving ? Math.abs(Math.sin(now * 10)) * 0.08 : 0;
      bounceGrp.position.y = THREE.MathUtils.lerp(
        bounceGrp.position.y,
        targetBounceY,
        Math.min(1, delta * 14)
      );
    }
  });

  return (
    <group ref={bounceGroupRef}>
      <group ref={groupRef}>
        <primitive object={clonedScene} scale={scale} position={offset} />
      </group>
    </group>
  );
}

interface ModelErrorBoundaryProps {
  resetKey: string;
  fallback: ReactNode;
  children: ReactNode;
}

interface ModelErrorBoundaryState {
  hasError: boolean;
}

class ModelErrorBoundary extends Component<
  ModelErrorBoundaryProps,
  ModelErrorBoundaryState
> {
  constructor(props: ModelErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ModelErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: ModelErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

/**
 * ErrorBoundary + Suspense wrapper around `CustomAvatarMesh`.
 * Automatically falls back to the system default 3-tier avatar while loading or if a `.glb` is corrupted.
 */
export function SafeCustomAvatarMesh({
  url,
  idleAnimName = null,
  moveAnimName = null,
  isMoving = false,
  isSeated = false,
  fallback,
}: CustomAvatarMeshProps & { fallback: ReactNode }) {
  return (
    <ModelErrorBoundary resetKey={url} fallback={fallback}>
      <Suspense fallback={fallback}>
        <CustomAvatarMesh
          key={url}
          url={url}
          idleAnimName={idleAnimName}
          moveAnimName={moveAnimName}
          isMoving={isMoving}
          isSeated={isSeated}
        />
      </Suspense>
    </ModelErrorBoundary>
  );
}
