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

// 2x enlarged custom `.glb` avatar dimensions with generous XZ allowance for anime hair/skirts/halos
export const CUSTOM_AVATAR_TARGET_HEIGHT = 3.3;
export const CUSTOM_AVATAR_MAX_WIDTH = 2.4;
// Vertical Y lift when seated (`isSeated`) so hips/thighs sit cleanly atop chair cushions (y = 0.49~0.51)
export const CUSTOM_AVATAR_SEATED_Y_OFFSET = 0.5;

// Exclude hidden/unexported Blender/Unity helper, bone-widget, collider & dummy nodes from bounding box calculation
const AUXILIARY_NODE_PATTERN =
  /not_exported|notexported|collider|collision|hitbox|hurtbox|bounding|bbox|gizmo|helper|shadow_proxy|shadowproxy|rig_helper|root_motion|dummy_|_dummy|locator|fx_dummy/i;

function isVisibleRenderableMesh(obj: THREE.Object3D): obj is THREE.Mesh {
  if (!(obj as THREE.Mesh).isMesh) return false;
  const mesh = obj as THREE.Mesh;

  const posAttr = mesh.geometry?.attributes?.position;
  if (!posAttr || posAttr.count === 0) return false;

  // Reject if this mesh or any ancestor is hidden or named as an auxiliary / not_exported node
  let cur: THREE.Object3D | null = mesh;
  while (cur) {
    if (!cur.visible) return false;
    if (cur.name && AUXILIARY_NODE_PATTERN.test(cur.name)) return false;
    cur = cur.parent;
  }

  // Skip fully invisible materials (e.g. hidden proxy / collider meshes with visible=false or opacity=0)
  const mat = mesh.material;
  if (mat && !Array.isArray(mat)) {
    if (mat.visible === false) return false;
    if (
      mat.transparent &&
      typeof mat.opacity === "number" &&
      mat.opacity <= 0.01
    ) {
      return false;
    }
  } else if (Array.isArray(mat) && mat.length > 0) {
    const anyVisible = mat.some(
      (m) =>
        m &&
        m.visible !== false &&
        !(m.transparent && typeof m.opacity === "number" && m.opacity <= 0.01)
    );
    if (!anyVisible) return false;
  }

  return true;
}

/**
 * Computes an accurate world-space `THREE.Box3` strictly from visible, renderable meshes
 * (`obj.isMesh && obj.visible`, excluding `not_exported` and auxiliary helper nodes),
 * preventing hidden rig anchors or unexported proxies from shrinking the avatar scale.
 */
export function computeVisibleAvatarBounds(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);

  const box = new THREE.Box3();
  const meshBox = new THREE.Box3();
  const tmpSize = new THREE.Vector3();

  root.traverse((obj) => {
    if (!isVisibleRenderableMesh(obj)) return;

    const skinned = obj as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) {
      skinned.skeleton?.update();
      skinned.computeBoundingBox();
      if (skinned.boundingBox && !skinned.boundingBox.isEmpty()) {
        meshBox.copy(skinned.boundingBox).applyMatrix4(skinned.matrixWorld);
        meshBox.getSize(tmpSize);
        if (
          Number.isFinite(meshBox.min.x) &&
          Number.isFinite(meshBox.min.y) &&
          Number.isFinite(meshBox.max.y) &&
          (tmpSize.x > 0.0001 || tmpSize.y > 0.0001 || tmpSize.z > 0.0001)
        ) {
          box.union(meshBox);
          return;
        }
      }
    }

    const geom = obj.geometry;
    if (!geom.boundingBox) {
      geom.computeBoundingBox();
    }
    if (geom.boundingBox && !geom.boundingBox.isEmpty()) {
      meshBox.copy(geom.boundingBox).applyMatrix4(obj.matrixWorld);
      if (
        Number.isFinite(meshBox.min.x) &&
        Number.isFinite(meshBox.min.y) &&
        Number.isFinite(meshBox.max.y)
      ) {
        box.union(meshBox);
      }
    }
  });

  // Safe fallback if every mesh was filtered out on an unusual model
  if (box.isEmpty()) {
    box.setFromObject(root);
  }

  return box;
}

interface CustomAvatarMeshProps {
  url: string;
  idleAnimName?: string | null;
  moveAnimName?: string | null;
  isMoving?: boolean;
  isSeated?: boolean;
  onResolvedHeight?: (height: number) => void;
}

/**
 * Renders an uploaded `.glb` custom 3D avatar model with:
 * 1. Independent `SkeletonUtils.clone(scene)` + per-instance `useAnimations(animations, groupRef)`
 * 2. Visible-mesh-only bounding-box normalization (2x scale: `TARGET_HEIGHT = 3.3`, `MAX_WIDTH = 2.4`),
 *    excluding `not_exported` & hidden helper nodes, centered on X/Z with feet aligned flush at `y = 0`
 * 3. Smooth seated elevation (`CUSTOM_AVATAR_SEATED_Y_OFFSET = 0.50`) so `isSeated` avatars rest cleanly atop chairs
 * 4. Smart built-in animation state machine (`run/walk` -> `idle` smooth crossfade, single-clip pause/reset,
 *    or gentle vertical bounce for static models) supporting BOTH local and remote players via XZ travel delta
 */
export function CustomAvatarMesh({
  url,
  idleAnimName = null,
  moveAnimName = null,
  isMoving = false,
  isSeated = false,
  onResolvedHeight,
}: CustomAvatarMeshProps) {
  const { scene, animations } = useGLTF(url);

  // bounceGroupRef handles seated Y-lift & static walk bob; groupRef hosts the isolated AnimationMixer target
  const groupRef = useRef<THREE.Group | null>(null);
  const bounceGroupRef = useRef<THREE.Group | null>(null);

  // Deep-clone scene via SkeletonUtils so multiple players using the same `.glb` never share transforms/bones
  const { clonedScene, scale, offset, renderedHeight } = useMemo(() => {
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
      renderedHeight: safeY * computedScale,
    };
  }, [scene]);

  // Notify parent AvatarMesh3D once of exact visible rendered height so overhead <Html> aligns cleanly above head/halo
  const onResolvedHeightRef = useRef(onResolvedHeight);
  onResolvedHeightRef.current = onResolvedHeight;
  useEffect(() => {
    onResolvedHeightRef.current?.(renderedHeight);
  }, [renderedHeight, url]);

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

    // 1. Measure real horizontal XZ travel distance since previous frame (ignores vertical seat-lift/bounce!)
    const currentPos = grp.getWorldPosition(tmpWorldPosRef.current);
    let deltaDist = 0;
    if (prevWorldPosRef.current) {
      deltaDist = Math.hypot(
        currentPos.x - prevWorldPosRef.current.x,
        currentPos.z - prevWorldPosRef.current.z
      );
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

    // 3. Seated Y-axis chair elevation + static/idle-only subtle vertical walk bounce
    const bounceGrp = bounceGroupRef.current;
    if (bounceGrp) {
      const needsBounce = animations.length === 0 || !moveClip;
      const seatedBaseY = isSeated ? CUSTOM_AVATAR_SEATED_Y_OFFSET : 0;
      const walkBounceY =
        needsBounce && activeMoving ? Math.abs(Math.sin(now * 10)) * 0.1 : 0;
      const targetY = seatedBaseY + walkBounceY;
      bounceGrp.position.y = THREE.MathUtils.lerp(
        bounceGrp.position.y,
        targetY,
        Math.min(1, delta * 14)
      );
    }
  });

  return (
    <group
      ref={bounceGroupRef}
      position={[0, isSeated ? CUSTOM_AVATAR_SEATED_Y_OFFSET : 0, 0]}
    >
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
  onResolvedHeight,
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
          onResolvedHeight={onResolvedHeight}
        />
      </Suspense>
    </ModelErrorBoundary>
  );
}
