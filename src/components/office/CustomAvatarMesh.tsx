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
// Horizontal center deviation threshold: keep model's native (0, 0) foot origin unless clearly off-center (> 0.5 units)
const HORIZONTAL_ORIGIN_DRIFT_THRESHOLD = 0.5;

// Strictly hidden/non-character ancestor group names (preserves generic wrapper groups like RootNode/Armature)
const EXCLUDED_ANCESTOR_PATTERN =
  /not_exported|notexported|collider|collision|hitbox|hurtbox|gizmo|helper|shadow_proxy|shadowproxy|fx_dummy/i;

// Mesh names excluded from sole/bounds computation (shadows, colliders, root/bone helpers, unexported proxies, floor planes)
const EXCLUDED_MESH_NAME_PATTERN =
  /shadow|collider|collision|hitbox|hurtbox|bounding|bbox|gizmo|helper|root|bone|not_exported|notexported|dummy|locator|ground_plane|floor_plane|fx_/i;

interface SkinnedMeshWithLegacy extends THREE.SkinnedMesh {
  boneTransform?: (index: number, target: THREE.Vector3) => THREE.Vector3;
}

export function clampModelYOffset(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(-0.5, Math.min(0.5, Number(value.toFixed(2))));
}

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

  if (
    enforceNameFilter &&
    mesh.name &&
    EXCLUDED_MESH_NAME_PATTERN.test(mesh.name)
  ) {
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

/**
 * Flags bones that currently have non-zero world scale.
 * Unity/game animations often hide unused props/weapons by scaling their bone to (0, 0, 0) underground;
 * skipping vertices bound solely to zero-scaled bones prevents invisible props from pulling `min.y` downward.
 */
function buildActiveBoneFlags(skeleton: THREE.Skeleton): Uint8Array {
  const bones = skeleton.bones;
  const scalesSq = new Float64Array(bones.length);
  let maxScaleSq = 0;
  for (let i = 0; i < bones.length; i++) {
    const e = bones[i].matrixWorld.elements;
    const sx = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
    const sy = e[4] * e[4] + e[5] * e[5] + e[6] * e[6];
    const sz = e[8] * e[8] + e[9] * e[9] + e[10] * e[10];
    const s = Math.max(sx, sy, sz);
    scalesSq[i] = s;
    if (s > maxScaleSq) maxScaleSq = s;
  }
  const threshold = Math.max(1e-12, maxScaleSq * 1e-6);
  const flags = new Uint8Array(bones.length);
  for (let i = 0; i < bones.length; i++) {
    flags[i] = scalesSq[i] > threshold ? 1 : 0;
  }
  return flags;
}

/**
 * Traverses every actual geometry vertex of a visible `Mesh` / `SkinnedMesh`, applying live bone deformation
 * (`applyBoneTransform` / legacy `boneTransform`) and transforming directly into `referenceGroup` local space.
 * Avoids all AABB-rotation bloat and stale bind-pose inaccuracies of `Box3.setFromObject()`.
 */
function measureSingleMeshVerticesInRefSpace(
  mesh: THREE.Mesh,
  invRefMatrix: THREE.Matrix4,
  targetBox: THREE.Box3,
  meshToRefMatrix: THREE.Matrix4,
  tempVec: THREE.Vector3
): boolean {
  const geom = mesh.geometry;
  const posAttr = geom.attributes?.position;
  if (!posAttr || posAttr.count === 0) return false;

  targetBox.makeEmpty();
  meshToRefMatrix.multiplyMatrices(invRefMatrix, mesh.matrixWorld);

  const skinned = mesh as SkinnedMeshWithLegacy;
  const hasSkinning =
    Boolean(skinned.isSkinnedMesh) &&
    Boolean(skinned.skeleton) &&
    Boolean(geom.attributes?.skinIndex) &&
    Boolean(geom.attributes?.skinWeight);

  const useApplyBone =
    hasSkinning && typeof skinned.applyBoneTransform === "function";
  const useLegacyBone =
    hasSkinning && !useApplyBone && typeof skinned.boneTransform === "function";

  let activeBones: Uint8Array | null = null;
  let skinIndexAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null =
    null;
  let skinWeightAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null =
    null;

  if (useApplyBone || useLegacyBone) {
    skinned.skeleton.update();
    activeBones = buildActiveBoneFlags(skinned.skeleton);
    skinIndexAttr = geom.attributes.skinIndex;
    skinWeightAttr = geom.attributes.skinWeight;
  }

  let validCount = 0;

  for (let i = 0; i < posAttr.count; i++) {
    // Skip vertices collapsed to 0-scale by hidden/unused animation bones
    if (activeBones && skinIndexAttr && skinWeightAttr) {
      const w0 = skinWeightAttr.getX(i);
      const w1 = skinWeightAttr.getY(i);
      const w2 = skinWeightAttr.getZ(i);
      const w3 = skinWeightAttr.getW(i);
      const hasVisibleInfluence =
        (w0 > 0.001 && activeBones[skinIndexAttr.getX(i)] === 1) ||
        (w1 > 0.001 && activeBones[skinIndexAttr.getY(i)] === 1) ||
        (w2 > 0.001 && activeBones[skinIndexAttr.getZ(i)] === 1) ||
        (w3 > 0.001 && activeBones[skinIndexAttr.getW(i)] === 1);
      if (!hasVisibleInfluence) {
        continue;
      }
    }

    tempVec.fromBufferAttribute(posAttr, i);

    if (useApplyBone) {
      skinned.applyBoneTransform(i, tempVec);
    } else if (useLegacyBone && skinned.boneTransform) {
      skinned.boneTransform(i, tempVec);
    }

    tempVec.applyMatrix4(meshToRefMatrix);

    if (
      Number.isFinite(tempVec.x) &&
      Number.isFinite(tempVec.y) &&
      Number.isFinite(tempVec.z)
    ) {
      targetBox.expandByPoint(tempVec);
      validCount++;
    }
  }

  return validCount > 0 && !targetBox.isEmpty();
}

interface CandidateMeshBounds {
  box: THREE.Box3;
  size: THREE.Vector3;
  transparent: boolean;
}

function collectSkinnedVertexBounds(
  modelRoot: THREE.Object3D,
  invRefMatrix: THREE.Matrix4,
  enforceNameFilter: boolean
): THREE.Box3 {
  const candidates: CandidateMeshBounds[] = [];
  const meshToRefMatrix = new THREE.Matrix4();
  const tempVec = new THREE.Vector3();
  const tmpSize = new THREE.Vector3();

  modelRoot.traverse((obj) => {
    if (!isRenderableVisibleMesh(obj, enforceNameFilter)) return;
    const meshBox = new THREE.Box3();
    if (
      !measureSingleMeshVerticesInRefSpace(
        obj,
        invRefMatrix,
        meshBox,
        meshToRefMatrix,
        tempVec
      )
    ) {
      return;
    }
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
    // Exclude oversized flat transparent floor / aura / shadow discs underneath the shoes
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
 * Computes the exact bounding box of all visible character vertices (including live `SkinnedMesh` bone deformation)
 * expressed directly in `referenceGroup`'s local coordinate space.
 */
export function measureSkinnedAvatarBoundsRelativeTo(
  modelRoot: THREE.Object3D,
  referenceGroup: THREE.Object3D
): THREE.Box3 {
  referenceGroup.updateMatrixWorld(true);
  modelRoot.updateMatrixWorld(true);

  const invRefMatrix = new THREE.Matrix4()
    .copy(referenceGroup.matrixWorld)
    .invert();

  let box = collectSkinnedVertexBounds(modelRoot, invRefMatrix, true);

  // Safe fallback if a model happened to name every mesh with an excluded keyword
  if (box.isEmpty()) {
    box = collectSkinnedVertexBounds(modelRoot, invRefMatrix, false);
  }

  return box;
}

interface CustomAvatarMeshProps {
  url: string;
  idleAnimName?: string | null;
  moveAnimName?: string | null;
  modelYOffset?: number | null;
  isMoving?: boolean;
  isSeated?: boolean;
  onResolvedHeight?: (height: number) => void;
}

/**
 * Renders an uploaded `.glb` custom 3D avatar model using a strict Dual-Group architecture:
 * - **Outer Group (`outerGroupRef`)**: Strictly `y = 0` when standing/moving (`!isSeated`), or
 *   `CUSTOM_AVATAR_SEATED_Y_OFFSET` (`0.50`) ONLY when `isSeated === true`.
 * - **Inner Group (`innerGroupRef`)**: Holds uniform 2x `scale` (`TARGET_HEIGHT = 3.3`, `MAX_WIDTH = 2.4`)
 *   and post-scale vertical ground compensation `position={[xOffset, autoGroundY + modelYOffset, zOffset]}`
 *   (preserving native `(0, 0)` foot origin unless drifted > 0.5 units so long hair/capes never push feet off the floor ring).
 * - **Live Skinned Vertex Grounding**: Traverses bone-deformed vertices via `applyBoneTransform` after animations
 *   start/switch (`requestAnimationFrame` + post-crossfade) to compute true shoe sole `trueMinY` and set `yOffset = -trueMinY`.
 */
export function CustomAvatarMesh({
  url,
  idleAnimName = null,
  moveAnimName = null,
  modelYOffset = 0,
  isMoving = false,
  isSeated = false,
  onResolvedHeight,
}: CustomAvatarMeshProps) {
  const { scene, animations } = useGLTF(url);

  // Dual-Group architecture isolating seat Y elevation from scale + sole grounding compensation
  const outerGroupRef = useRef<THREE.Group | null>(null);
  const innerGroupRef = useRef<THREE.Group | null>(null);

  const clampedUserYOffset = clampModelYOffset(modelYOffset);

  // Deep-clone scene via SkeletonUtils, compute 2x uniform scale, then measure post-scale skinned vertex bounds
  const {
    clonedScene,
    scale,
    xOffset,
    zOffset,
    initialAutoGroundY,
    renderedHeight,
  } = useMemo(() => {
    const clone = SkeletonUtils.clone(scene);
    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        child.frustumCulled = false;
      }
    });

    // Pass 1: Measure raw visible skinned vertices to compute 2x target height scale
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

    const computedScale = Math.min(
      CUSTOM_AVATAR_TARGET_HEIGHT / safeY,
      CUSTOM_AVATAR_MAX_WIDTH / safeXZ
    );

    // Pass 2: Apply 2x scale inside Dual-Group structure and measure exact post-scale shoe sole `trueMinY`
    const measureOuter = new THREE.Group();
    const measureInner = new THREE.Group();
    measureInner.scale.setScalar(computedScale);
    measureInner.add(clone);
    measureOuter.add(measureInner);

    const scaledBox = measureSkinnedAvatarBoundsRelativeTo(clone, measureOuter);
    measureInner.remove(clone);

    const scaledSize = scaledBox.isEmpty()
      ? new THREE.Vector3(1, safeY * computedScale, 1)
      : scaledBox.getSize(new THREE.Vector3());
    const scaledCenter = scaledBox.isEmpty()
      ? new THREE.Vector3(0, 0, 0)
      : scaledBox.getCenter(new THREE.Vector3());

    // Preserve model's native horizontal origin (0, 0) so long hair/capes never push feet off the golden ring;
    // only recenter X or Z if the character clearly drifted > 0.5 units from origin.
    const resolvedXOffset =
      Math.abs(scaledCenter.x) > HORIZONTAL_ORIGIN_DRIFT_THRESHOLD
        ? -scaledCenter.x
        : 0;
    const resolvedZOffset =
      Math.abs(scaledCenter.z) > HORIZONTAL_ORIGIN_DRIFT_THRESHOLD
        ? -scaledCenter.z
        : 0;

    const rawMinY = scaledBox.isEmpty() ? 0 : scaledBox.min.y;
    const safeInitialAutoY =
      Number.isFinite(rawMinY) &&
      Math.abs(rawMinY) <= CUSTOM_AVATAR_TARGET_HEIGHT * 2.5
        ? -rawMinY
        : 0;

    return {
      clonedScene: clone,
      scale: computedScale,
      xOffset: resolvedXOffset,
      zOffset: resolvedZOffset,
      initialAutoGroundY: safeInitialAutoY,
      renderedHeight:
        scaledSize.y > 0.0001 ? scaledSize.y : safeY * computedScale,
    };
  }, [scene]);

  // Refs storing calibrated auto ground Y and user slider offset (updated imperatively so re-renders never reset calibration)
  const autoGroundYRef = useRef<number>(initialAutoGroundY);
  const userYOffsetRef = useRef<number>(clampedUserYOffset);
  userYOffsetRef.current = clampedUserYOffset;

  const onResolvedHeightRef = useRef(onResolvedHeight);
  onResolvedHeightRef.current = onResolvedHeight;

  useEffect(() => {
    onResolvedHeightRef.current?.(renderedHeight);
  }, [renderedHeight, url]);

  const applyInnerPosition = useCallback(() => {
    const innerGrp = innerGroupRef.current;
    if (!innerGrp) return;
    innerGrp.position.set(
      xOffset,
      autoGroundYRef.current + userYOffsetRef.current,
      zOffset
    );
    innerGrp.updateMatrixWorld(true);
  }, [xOffset, zOffset]);

  // Reset auto ground Y when a new model loads
  useLayoutEffect(() => {
    autoGroundYRef.current = initialAutoGroundY;
    applyInnerPosition();
  }, [applyInnerPosition, initialAutoGroundY]);

  // Immediately reflect Wardrobe height fine-tune slider (`model_y_offset`) without re-running vertex scan
  useLayoutEffect(() => {
    userYOffsetRef.current = clampedUserYOffset;
    applyInnerPosition();
  }, [applyInnerPosition, clampedUserYOffset]);

  // Strictly lock outer group Y to 0 when standing/moving (`!isSeated`) or chair cushion height when seated
  useLayoutEffect(() => {
    const outerGrp = outerGroupRef.current;
    if (outerGrp) {
      outerGrp.position.y = isSeated ? CUSTOM_AVATAR_SEATED_Y_OFFSET : 0;
      outerGrp.updateMatrixWorld(true);
    }
  }, [isSeated]);

  // Bind independent AnimationMixer to this instance's innerGroupRef
  const { actions, names } = useAnimations(animations, innerGroupRef);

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
   * Computes exact bone-deformed lowest shoe vertex (`trueMinY`) relative to `outerGroupRef`
   * after animations update skeleton bone matrices, then sets `autoGroundY = -trueMinY`
   * (with safety fallback to `0` if anomalous) and preserves the user's `model_y_offset` fine-tuning.
   */
  const recalibrateGroundFromSkinnedVertices = useCallback(() => {
    const outerGrp = outerGroupRef.current;
    const innerGrp = innerGroupRef.current;
    if (!outerGrp || !innerGrp) return;

    const liveBox = measureSkinnedAvatarBoundsRelativeTo(clonedScene, outerGrp);
    if (liveBox.isEmpty() || !Number.isFinite(liveBox.min.y)) return;

    // Subtract current innerGroup.position.y to obtain pure pose sole height when yOffset = 0
    const trueMinY = liveBox.min.y - innerGrp.position.y;

    if (
      Number.isFinite(trueMinY) &&
      Math.abs(trueMinY) <= CUSTOM_AVATAR_TARGET_HEIGHT * 2.5
    ) {
      autoGroundYRef.current = -trueMinY;
    } else {
      autoGroundYRef.current = 0;
    }

    applyInnerPosition();

    const liveHeight = liveBox.max.y - liveBox.min.y;
    if (Number.isFinite(liveHeight) && liveHeight > 0.5) {
      onResolvedHeightRef.current?.(liveHeight);
    }
  }, [applyInnerPosition, clonedScene]);

  // Schedules next-frame calibration + follow-up calibration after 0.2s animation crossfade finishes
  const scheduleGroundRecalibration = useCallback(() => {
    cancelPendingCalibrations();
    rafCalibRef.current = requestAnimationFrame(() => {
      rafCalibRef.current = null;
      recalibrateGroundFromSkinnedVertices();
    });
    postBlendTimerRef.current = setTimeout(() => {
      postBlendTimerRef.current = null;
      postBlendRafRef.current = requestAnimationFrame(() => {
        postBlendRafRef.current = null;
        recalibrateGroundFromSkinnedVertices();
      });
    }, 240);
  }, [cancelPendingCalibrations, recalibrateGroundFromSkinnedVertices]);

  // Reset animation machine cleanly when model URL or chosen Idle/Move clip overrides change
  useEffect(() => {
    cancelPendingCalibrations();
    Object.values(actions).forEach((act) => {
      act?.stop();
    });
    activeStateRef.current = "init";
    currentActionNameRef.current = null;
    prevWorldPosRef.current = null;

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
    const grp = innerGroupRef.current;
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

    // Re-scan bone-deformed vertices after Idle/Move animation starts or switches
    if (animationChanged) {
      scheduleGroundRecalibration();
    }

    // 3. Outer Group Y: Strictly y = 0 when standing/moving (`!isSeated`), seat height ONLY when `isSeated === true`
    const outerGrp = outerGroupRef.current;
    if (outerGrp) {
      if (isSeated) {
        outerGrp.position.y = THREE.MathUtils.lerp(
          outerGrp.position.y,
          CUSTOM_AVATAR_SEATED_Y_OFFSET,
          Math.min(1, delta * 14)
        );
      } else {
        const needsBounce = animations.length === 0 || !moveClip;
        if (needsBounce && activeMoving) {
          const targetBounceY = Math.abs(Math.sin(now * 10)) * 0.08;
          outerGrp.position.y = THREE.MathUtils.lerp(
            outerGrp.position.y,
            targetBounceY,
            Math.min(1, delta * 14)
          );
        } else {
          outerGrp.position.y = 0;
        }
      }
    }
  });

  return (
    <group ref={outerGroupRef}>
      <group ref={innerGroupRef} scale={scale}>
        <primitive object={clonedScene} />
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
  modelYOffset = 0,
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
          modelYOffset={modelYOffset}
          isMoving={isMoving}
          isSeated={isSeated}
          onResolvedHeight={onResolvedHeight}
        />
      </Suspense>
    </ModelErrorBoundary>
  );
}
