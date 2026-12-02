/**
 * Shared animation-clip classification and lazy client-side `.glb` animation inspector.
 * Pure helper (`classifyAvatarClips`) has zero Three.js dependency; the file/URL inspectors
 * dynamically import `GLTFLoader` strictly on demand in the browser.
 */

export interface ClassifiedAvatarClips {
  moveClip: string | null;
  idleClip: string | null;
  allNames: string[];
  hasBuiltInAnimation: boolean;
}

const RUN_PATTERN = /run|running|sprint|jog|跑步|奔跑/i;
const WALK_PATTERN = /walk|walking|move|stride|locomotion|走路|行走|移動/i;
const IDLE_PATTERN = /idle|stand|breath|wait|rest|待機|站立|靜止/i;

/**
 * Classifies `.glb` animation clip names into `moveClip` (run/walk) and `idleClip` (idle/stand):
 * - `moveClip`: prefers `run / running / sprint / 跑步`, then falls back to `walk / walking / move / 走路`;
 *   if the model only contains 1 clip and it isn't named idle/stand, treats that sole clip as `moveClip`.
 * - `idleClip`: matches `idle / stand / breath / 待機`; if unmatched and multiple clips exist,
 *   picks the first clip distinct from `moveClip`.
 */
export function classifyAvatarClips(names: string[]): ClassifiedAvatarClips {
  const cleanNames = names.filter((n) => typeof n === "string" && n.length > 0);
  if (cleanNames.length === 0) {
    return {
      moveClip: null,
      idleClip: null,
      allNames: [],
      hasBuiltInAnimation: false,
    };
  }

  let moveClip: string | null =
    cleanNames.find((n) => RUN_PATTERN.test(n)) ??
    cleanNames.find((n) => WALK_PATTERN.test(n)) ??
    null;

  if (!moveClip && cleanNames.length === 1 && !IDLE_PATTERN.test(cleanNames[0])) {
    moveClip = cleanNames[0];
  }

  let idleClip: string | null =
    cleanNames.find((n) => n !== moveClip && IDLE_PATTERN.test(n)) ?? null;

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
        reject(err instanceof Error ? err : new Error("無法解析此 .glb 模型檔案"));
      }
    );
  });
}

/**
 * Fetches & inspects an already-uploaded `.glb` model URL to report detected built-in animations.
 */
export async function inspectGlbAnimationsFromUrl(
  url: string
): Promise<ClassifiedAvatarClips> {
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) {
    throw new Error("無法下載 3D 模型進行動作偵測");
  }
  const buffer = await res.arrayBuffer();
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
        reject(err instanceof Error ? err : new Error("無法解析 3D 模型動作"));
      }
    );
  });
}
