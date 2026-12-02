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
import { useFrame } from "@react-three/fiber";
import { useAnimations, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { resolveEffectiveAvatarClips } from "@/lib/glb-inspector";

// 2x enlarged custom `.glb` avatar dimensions with generous XZ allowance for anime hair/skirts/halos
export const CUSTOM_AVATAR_TARGET_HEIGHT = 3.3;
export const CUSTOM_AVATAR_MAX_WIDTH = 2.4;
// Vertical Y lift applied ONLY when seated (`isSeated === true`) so character rests atop chair cushions (y = 0.49~0.51)
export const CUSTOM_AVATAR_SEATED_Y_OFFSET = 0.5;

// Strictly hidden/non-character ancestor group names (intentionally preserves generic wrapper groups like RootNode/Armature)
const EXCLUDED_ANCESTOR_PATTERN =
  /not_exported|notexported|collider|collision|hitbox|hurtbox|gizmo|helper|shadow_proxy|shadowproxy|fx_dummy/i;

// Mesh names excluded from sole/bounds computation (shadows, colliders, root/bone helpers, unexported proxies, floor planes)
const EXCLUDED_MESH_NAME_PATTERN =
  /shadow|collider|collision|hitbox|hurtbox|bounding|bbox|gizmo|helper|root|bone|not_exported|notexported|dummy|locator|ground_plane|floor_plane|fx_/i;

function isMeshMaterialTransparent(mesh: THREE.Mesh): boolean {
  const mat = mesh.material;
  if (!mat) return false;
  if (Array.isArray(mat)) {
    return (
      mat.length > 0 &&
      mat.every(
        (m) =>
          Boolean(m?.transparent) ||
          (typeof m?.opacity === "number" && m.opacity < 0.98)
      )
    );
  }
  return (
    Boolean(mat.transparent) ||
    (typeof mat.opacity === "number" && mat.opacity < 0.98)
  );
}

function isMeshMaterialInvisible(mesh: THREE.Mesh): boolean {
  const mat = mesh.material;
  if (!mat) return false;
  if (!Array.isArray(mat)) {
    if (mat.visible === false) return true;
    if (
      mat.transparent &&
      typeof mat.opacity === "number" &&
      mat.opacity <= 0.01
    ) {
      return true;
    }
    return false;
  }
  if (mat.length === 0) return false;
  return !mat.some(
    (m) =>
      m &&
      m.visible !== false &&
      !(m.transparent && typeof m.opacity === "number" && m.opacity <= 0.01)
  );
}

function isRenderableVisibleMesh(
  obj: THREE.Object3D,
  enforceNameFilter: boolean
): obj is THREE.Mesh {
  if (!(obj as THREE.Mesh).isMesh) return false;
  const mesh = obj as THREE.Mesh;

  if (!mesh.visible || !mesh.geometry) return false;
  const posAttr = mesh.geometry.attributes?.position;
  if (!posAttr || posAttr.count === 0) return false;
  if (isMeshMaterialInvisible(mesh)) return false;

  if (enforceNameFilter && mesh.name && EXCLUDED_MESH_NAME_PATTERN.test(mesh.name)) {
    return false;
  }

  // Walk ancestor chain: reject if any parent is hidden or explicitly an auxiliary/not_exported container
  let cur: THREE.Object3D | null = mesh.parent;
  while (cur) {
    if (!cur.visible) return false;
    if (
      enforceNameFilter &&
      cur.name &&
      EXCLUDED_ANCESTOR_PATTERN.test(cur.name)
    ) {
      return false;
    }
    cur = cur.parent;
  }

  return true;
}

function computeSingleMeshWorldBox(
  mesh: THREE.Mesh,
  target: THREE.Box3,
  tmpSize: THREE.Vector3
): boolean {
  const skinned = mesh as THREE.SkinnedMesh;
  if (skinned.isSkinnedMesh) {
    skinned.skeleton?.update();
    skinned.computeBoundingBox();
    if (skinned.boundingBox && !skinned.boundingBox.isEmpty()) {
      target.copy(skinned.boundingBox).applyMatrix4(skinned.matrixWorld);
      target.getSize(tmpSize);
      if (
        Number.isFinite(target.min.x) &&
        Number.isFinite(target.min.y) &&
        Number.isFinite(target.max.y) &&
        (tmpSize.x > 0.0001 || tmpSize.y > 0.0001 || tmpSize.z > 0.0001)
      ) {
        return true;
      }
    }
  }

  const geom = mesh.geometry;
  if (!geom.boundingBox) {
    geom.computeBoundingBox();
  }
  if (geom.boundingBox && !geom.boundingBox.isEmpty()) {
    target.copy(geom.boundingBox).applyMatrix4(mesh.matrixWorld);
    if (
      Number.isFinite(target.min.x) &&
      Number.isFinite(target.min.y) &&
      Number.isFinite(target.max.y)
    ) {
      return true;
    }
  }
  return false;
}

interface CandidateMeshBounds {
  box: THREE.Box3;
  size: THREE.Vector3;
  transparent: boolean;
}

function collectVisibleBounds(
  root: THREE.Object3D,
  enforceNameFilter: boolean
): THREE.Box3 {
  const candidates: CandidateMeshBounds[] = [];
  const tmpSize = new THREE.Vector3();

  root.traverse((obj) => {
    if (!isRenderableVisibleMesh(obj, enforceNameFilter)) return;
    const meshBox = new THREE.Box3();
    if (!computeSingleMeshWorldBox(obj, meshBox, tmpSize)) return;
    const size = meshBox.getSize(new THREE.Vector3());
    candidates.push({
      box: meshBox,
      size,
      transparent: isMeshMaterialTransparent(obj),
    });
  });

  if (candidates.length === 0) {
    return new THREE.Box3();
  }

  // Reference height from opaque character meshes (scale-invariant across mm / cm / m / post-scale models)
  const opaqueBox = new THREE.Box3();
  candidates.forEach((c) => {
    if (!c.transparent) opaqueBox.union(c.box);
  });
  const refHeight = opaqueBox.isEmpty()
    ? Math.max(...candidates.map((c) => c.size.y))
    : opaqueBox.getSize(tmpSize).y;

  const finalBox = new THREE.Box3();
  candidates.forEach((c) => {
    // Exclude oversized flat transparent floor / aura / shadow discs that sit underneath the feet
    if (c.transparent && refHeight > 0.0001) {
      const maxHoriz = Math.max(c.size.x, c.size.z);
      const areaXZ = c.size.x * c.size.z;
      const isFlatSheet =
        c.size.y < Math.max(refHeight * 0.04, maxHoriz * 0.05);
      const isLargeBaseArea =
        maxHoriz > refHeight * 0.35 || areaXZ > refHeight * refHeight * 0.12;
      if (isFlatSheet && isLargeBaseArea) {
        return;
      }
    }
    finalBox.union(c.box);
  });

  if (finalBox.isEmpty()) {
    candidates.forEach((c) => finalBox.union(c.box));
  }

  return finalBox;
}

/**
 * Computes an accurate world-space `THREE.Box3` strictly from visible, renderable meshes
 * (`obj.isMesh && obj.visible && obj.geometry`), excluding `shadow`, `collider`, `root`, `bone`,
 * `not_exported`, hidden nodes, and oversized flat transparent floor/base planes.
 */
export function computeVisibleAvatarBounds(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);

  let box = collectVisibleBounds(root, true);

  // Safe fallback if a model happened to name every single mesh with an excluded keyword
  if (box.isEmpty()) {
    box = collectVisibleBounds(root, false);
  }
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
 * 1. Independent `SkeletonUtils.clone(scene)` + per-instance `useAnimations(animations, animRootRef)`
 * 2. Post-scale visible-mesh-only bounding-box normalization (2x scale: `TARGET_HEIGHT = 3.3`, `MAX_WIDTH = 2.4`),
 *    excluding shadows, colliders, root/bone helpers, `not_exported` nodes & oversized flat transparent base planes
 * 3. Strict separation of standing/moving (`y = 0`) vs seated (`y = CUSTOM_AVATAR_SEATED_Y_OFFSET = 0.50`)
 * 4. Post-animation `requestAnimationFrame` ground re-calibration so animated root-bone keyframes never float off `y = 0`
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

  // Layer 1: seatGroupRef -> strictly y = 0 when !isSeated (or +0.50 ONLY when isSeated === true)
  // Layer 2: groundGroupRef -> exact post-scale [-center.x, -min.y, -center.z] grounding compensation (updated imperatively)
  // Layer 3: animRootRef -> uniform 2x scale + AnimationMixer target wrapping untouched clonedScene
  const seatGroupRef = useRef<THREE.Group | null>(null);
  const groundGroupRef = useRef<THREE.Group | null>(null);
  const animRootRef = useRef<THREE.Group | null>(null);

  // Deep-clone scene via SkeletonUtils and measure exact post-scale sole min.y & XZ center
  const { clonedScene, scale, initialGroundOffset, renderedHeight } =
    useMemo(() => {
      const clone = SkeletonUtils.clone(scene);
      clone.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          child.frustumCulled = false;
        }
      });

      // Pass 1: Measure raw visible character dimensions to determine uniform 2x scale
      const rawBox = computeVisibleAvatarBounds(clone);
      const rawSize = rawBox.getSize(new THREE.Vector3());

      const safeY = rawSize.y > 0.0001 ? rawSize.y : 1;
      const maxXZ = Math.max(rawSize.x, rawSize.z);
      const safeXZ = maxXZ > 0.0001 ? maxXZ : 1;

      const computedScale = Math.min(
        CUSTOM_AVATAR_TARGET_HEIGHT / safeY,
        CUSTOM_AVATAR_MAX_WIDTH / safeXZ
      );

      // Pass 2: Apply scale in a clean group, update all world matrices, and measure true post-scale sole min.y
      const measureGroup = new THREE.Group();
      measureGroup.scale.setScalar(computedScale);
      measureGroup.add(clone);
      measureGroup.updateMatrixWorld(true);

      const scaledBox = computeVisibleAvatarBounds(measureGroup);
      const scaledSize = scaledBox.getSize(new THREE.Vector3());
      const scaledCenter = scaledBox.getCenter(new THREE.Vector3());

      // Detach cleanly so R3F mounts `clone` inside <group ref={animRootRef} scale={scale}>
      measureGroup.remove(clone);

      return {
        clonedScene: clone,
        scale: computedScale,
        initialGroundOffset: [
          -scaledCenter.x,
          -scaledBox.min.y,
          -scaledCenter.z,
        ] as [number, number, number],
        renderedHeight:
          scaledSize.y > 0.0001 ? scaledSize.y : safeY * computedScale,
      };
    }, [scene]);

  const onResolvedHeightRef = useRef(onResolvedHeight);
  onResolvedHeightRef.current = onResolvedHeight;

  useEffect(() => {
    onResolvedHeightRef.current?.(renderedHeight);
  }, [renderedHeight, url]);

  // Apply initial post-scale grounding offset imperatively so R3F re-renders never overwrite animated recalibration
  useLayoutEffect(() => {
    const groundGrp = groundGroupRef.current;
    if (groundGrp) {
      groundGrp.position.set(
        initialGroundOffset[0],
        initialGroundOffset[1],
        initialGroundOffset[2]
      );
      groundGrp.updateMatrixWorld(true);
    }
  }, [initialGroundOffset]);

  // Strictly enforce y = 0 immediately when leaving a chair (`!isSeated`) with zero residual offset
  useLayoutEffect(() => {
    const seatGrp = seatGroupRef.current;
    if (seatGrp) {
      seatGrp.position.y = isSeated ? CUSTOM_AVATAR_SEATED_Y_OFFSET : 0;
      seatGrp.updateMatrixWorld(true);
    }
  }, [isSeated]);

  // Bind independent AnimationMixer to this instance's animRootRef
  const { actions, names } = useAnimations(animations, animRootRef);

  // Resolve effective Idle & Move clips honoring user-selected Wardrobe overrides (or auto-detection fallback)
  const clipMap = useMemo(
    () => resolveEffectiveAvatarClips(names, idleAnimName, moveAnimName),
    [idleAnimName, moveAnimName, names]
  );

  // Mutable animation & movement tracking refs (zero React re-renders per frame!)
  const prevWorldPosRef = useRef<THREE.Vector3 | null>(null);
  const tmpWorldPosRef = useRef(new THREE.Vector3());
  const tmpSeatPosRef = useRef(new THREE.Vector3());
  const lastMoveTimeRef = useRef<number>(0);
  const activeStateRef = useRef<"init" | "moving" | "idle">("init");
  const currentActionNameRef = useRef<string | null>(null);
  const rafCalibRef = useRef<number | null>(null);
  const postBlendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postBlendRafRef = useRef<number | null>(null);

  const cancelPendingCalibrations = useCallback(() => {
    if (rafCalibRef.current !== null) {
      cancelAnimationFrame(rafCalibRef.current);
      rafCalibRef.current = null;
    }
    if (postBlendTimerRef.current !== null) {
      clearTimeout(postBlendTimerRef.current);
      postBlendTimerRef.current = null;
    }
    if (postBlendRafRef.current !== null) {
      cancelAnimationFrame(postBlendRafRef.current);
      postBlendRafRef.current = null;
    }
  }, []);

  /**
   * Re-measures the live animated visible meshes' world-space `min.y` relative to `seatGroupRef`
   * and adjusts `groundGroupRef.position.y` by `-soleDeltaY` so shoes remain firmly planted on y = 0
   * even when Idle / Move animation keyframes displace the root bone vertically.
   */
  const recalibrateGroundY = useCallback(() => {
    const seatGrp = seatGroupRef.current;
    const groundGrp = groundGroupRef.current;
    const animGrp = animRootRef.current;
    if (!seatGrp || !groundGrp || !animGrp) return;

    seatGrp.updateMatrixWorld(true);
    const liveBox = computeVisibleAvatarBounds(animGrp);
    if (liveBox.isEmpty() || !Number.isFinite(liveBox.min.y)) return;

    const seatWorldY = seatGrp.getWorldPosition(tmpSeatPosRef.current).y;
    const soleOffsetFromSeatOrigin = liveBox.min.y - seatWorldY;

    if (Math.abs(soleOffsetFromSeatOrigin) > 0.002) {
      groundGrp.position.y -= soleOffsetFromSeatOrigin;
      groundGrp.updateMatrixWorld(true);
    }

    const liveHeight = liveBox.max.y - liveBox.min.y;
    if (Number.isFinite(liveHeight) && liveHeight > 0.5) {
      onResolvedHeightRef.current?.(liveHeight);
    }
  }, []);

  // Schedules immediate next-frame calibration + follow-up calibration once 0.2s animation crossfade settles
  const scheduleGroundRecalibration = useCallback(() => {
    cancelPendingCalibrations();
    rafCalibRef.current = requestAnimationFrame(() => {
      rafCalibRef.current = null;
      recalibrateGroundY();
    });
    postBlendTimerRef.current = setTimeout(() => {
      postBlendTimerRef.current = null;
      postBlendRafRef.current = requestAnimationFrame(() => {
        postBlendRafRef.current = null;
        recalibrateGroundY();
      });
    }, 240);
  }, [cancelPendingCalibrations, recalibrateGroundY]);

  // Reset animation machine cleanly when model URL or chosen Idle/Move clip overrides change
  useEffect(() => {
    cancelPendingCalibrations();
    Object.values(actions).forEach((act) => {
      act?.stop();
    });
    activeStateRef.current = "init";
    currentActionNameRef.current = null;
    prevWorldPosRef.current = null;

    // Also run a post-mount frame check for static models with zero clips
    scheduleGroundRecalibration();

    return () => {
      cancelPendingCalibrations();
      Object.values(actions).forEach((act) => {
        act?.stop();
      });
    };
  }, [
    actions,
    cancelPendingCalibrations,
    clipMap.idleClip,
    clipMap.moveClip,
    scheduleGroundRecalibration,
    url,
  ]);

  useFrame((state, delta) => {
    const grp = animRootRef.current;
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
    let animationChanged = false;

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
            animationChanged = true;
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
        animationChanged = true;
      }
    } else if (idleClip) {
      // Case C: Only idleClip exists -> loop idle gently + subtle walk bounce when moving
      const idleAction = actions[idleClip];
      if (idleAction && activeStateRef.current === "init") {
        idleAction.paused = false;
        idleAction.reset().fadeIn(0.2).play();
        currentActionNameRef.current = idleClip;
        activeStateRef.current = nextState;
        animationChanged = true;
      }
    }

    // Re-measure sole min.y after animation starts/switches so root-bone vertical offsets never float the avatar
    if (animationChanged) {
      scheduleGroundRecalibration();
    }

    // 3. Strict Standing/Moving (y = 0) vs Seated (`isSeated === true` -> chair cushion offset)
    const seatGrp = seatGroupRef.current;
    if (seatGrp) {
      if (isSeated) {
        seatGrp.position.y = THREE.MathUtils.lerp(
          seatGrp.position.y,
          CUSTOM_AVATAR_SEATED_Y_OFFSET,
          Math.min(1, delta * 14)
        );
      } else {
        const needsBounce = animations.length === 0 || !moveClip;
        if (needsBounce && activeMoving) {
          const targetBounceY = Math.abs(Math.sin(now * 10)) * 0.08;
          seatGrp.position.y = THREE.MathUtils.lerp(
            seatGrp.position.y,
            targetBounceY,
            Math.min(1, delta * 14)
          );
        } else {
          // Strictly locked at ground y = 0 whenever standing or playing built-in move animation
          seatGrp.position.y = 0;
        }
      }
    }
  });

  return (
    <group ref={seatGroupRef}>
      <group ref={groundGroupRef}>
        <group ref={animRootRef} scale={scale}>
          <primitive object={clonedScene} />
        </group>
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
