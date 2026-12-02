/**
 * Shared animation-clip classification and lazy client-side `.glb` animation inspector.
 * Pure helpers (`classifyAvatarClips`, `resolveEffectiveAvatarClips`) have zero Three.js dependency;
 * the file/URL inspectors dynamically import `GLTFLoader` strictly on demand in the browser.
 */

export const ANIM_NONE_SENTINEL = "__none__";

export interface ClassifiedAvatarClips {
  moveClip: string | null;
  idleClip: string | null;
  allNames: string[];
  hasBuiltInAnimation: boolean;
}

// Game-ripped & standard animation keyword tiers (case-insensitive)
const MOVE_PRIMARY_PATTERN =
  /move_ingame|running|sprint|run|jog|跑步|奔跑/i;
const MOVE_SECONDARY_PATTERN =
  /cafe_walk|walking|walk|move|stride|locomotion|走路|行走|移動/i;

const IDLE_PRIMARY_PATTERN =
  /cafe_idle|normal_idle|lobby|idle|待機|閒置/i;
const IDLE_SECONDARY_PATTERN = /stand|breath|wait|rest|站立|靜止/i;

/**
 * Classifies `.glb` animation clip names into `moveClip` (run/walk) and `idleClip` (idle/stand)
 * with expanded support for game-ripped character naming conventions (`Move_Ingame`, `Cafe_Walk`,
 * `Cafe_Idle`, `Normal_Idle`, `Lobby`, etc.):
 * - `moveClip`: prefers `run / running / sprint / move_ingame / 跑步`, then `cafe_walk / walk / walking / move / 走路`;
 *   if the model only contains 1 clip and it isn't an idle clip, uses that sole clip as `moveClip`.
 * - `idleClip`: prefers `cafe_idle / normal_idle / lobby / idle / 待機 / 閒置`, then `stand / breath / wait`;
 *   if unmatched and multiple clips exist, picks the first clip distinct from `moveClip`.
 */
export function classifyAvatarClips(names: string[]): ClassifiedAvatarClips {
  const cleanNames = Array.from(
    new Set(names.filter((n) => typeof n === "string" && n.length > 0))
  );
  if (cleanNames.length === 0) {
    return {
      moveClip: null,
      idleClip: null,
      allNames: [],
      hasBuiltInAnimation: false,
    };
  }

  let moveClip: string | null =
    cleanNames.find((n) => MOVE_PRIMARY_PATTERN.test(n)) ??
    cleanNames.find((n) => MOVE_SECONDARY_PATTERN.test(n)) ??
    null;

  const isIdleName = (n: string) =>
    IDLE_PRIMARY_PATTERN.test(n) || IDLE_SECONDARY_PATTERN.test(n);

  if (!moveClip && cleanNames.length === 1 && !isIdleName(cleanNames[0])) {
    moveClip = cleanNames[0];
  }

  let idleClip: string | null =
    cleanNames.find((n) => n !== moveClip && IDLE_PRIMARY_PATTERN.test(n)) ??
    cleanNames.find((n) => n !== moveClip && IDLE_SECONDARY_PATTERN.test(n)) ??
    null;

  if (!idleClip && cleanNames.length > 1) {
    idleClip = cleanNames.find((n) => n !== moveClip) ?? null;
  }

  return {
    moveClip,
    idleClip,
    allNames: cleanNames,
    hasBuiltInAnimation: Boolean(moveClip || idleClip),
  };
}

/**
 * Resolves the effective `idleClip` and `moveClip` honoring user-selected overrides from the Wardrobe:
 * - `ANIM_NONE_SENTINEL` ("__none__") explicitly disables that clip (static standing / bounce)
 * - A valid clip name present in `names` takes top priority
 * - `null` / `undefined` (or stale clip name not in current model) falls back to auto-detection
 */
export function resolveEffectiveAvatarClips(
  names: string[],
  idleAnimOverride?: string | null,
  moveAnimOverride?: string | null
): {
  idleClip: string | null;
  moveClip: string | null;
  autoDetected: ClassifiedAvatarClips;
} {
  const autoDetected = classifyAvatarClips(names);
  const nameSet = new Set(autoDetected.allNames);

  let idleClip: string | null;
  if (idleAnimOverride === ANIM_NONE_SENTINEL) {
    idleClip = null;
  } else if (idleAnimOverride && nameSet.has(idleAnimOverride)) {
    idleClip = idleAnimOverride;
  } else {
    idleClip = autoDetected.idleClip;
  }

  let moveClip: string | null;
  if (moveAnimOverride === ANIM_NONE_SENTINEL) {
    moveClip = null;
  } else if (moveAnimOverride && nameSet.has(moveAnimOverride)) {
    moveClip = moveAnimOverride;
  } else {
    moveClip = autoDetected.moveClip;
  }

  return {
    idleClip,
    moveClip,
    autoDetected,
  };
}

/**
 * Parses a local `.glb` File in-browser (zero server roundtrip) to detect built-in animations.
 */
export async function inspectGlbAnimationsFromFile(
  file: File
): Promise<ClassifiedAvatarClips> {
  const buffer = await file.arrayBuffer();
  const { GLTFLoader } = await import(
    "three/examples/jsm/loaders/GLTFLoader.js"
  );
  const loader = new GLTFLoader();
  return new Promise<ClassifiedAvatarClips>((resolve, reject) => {
    loader.parse(
      buffer,
      "",
      (gltf) => {
        const names = (gltf.animations ?? []).map((a) => a.name || "Clip");
        resolve(classifyAvatarClips(names));
      },
      (err) => {
        reject(
          err instanceof Error ? err : new Error("無法解析此 .glb 模型檔案")
        );
      }
    );
  });
}
