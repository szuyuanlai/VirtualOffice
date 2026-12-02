import type { OfficeZone, SeatId, WorkspaceMember } from "@/types/database";

export type DeskVariant = "owner" | "manager" | "employee";

export interface DynamicDeskPlacement {
  key: string;
  seatId: SeatId | null;
  member: WorkspaceMember | null;
  variant: DeskVariant;
  department: string;
  deskPos: [number, number, number];
  chairPos: [number, number, number];
  spawnPos: [number, number];
  rotationY: number;
  width: number;
  depth: number;
}

export interface DepartmentBand {
  name: string;
  centerX: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ZoneBounds {
  id: OfficeZone;
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  teleportPos: [number, number];
}

export interface WallDoorAnchor {
  pos: [number, number, number];
  triggerPos: [number, number];
  returnPos: [number, number];
  rotationY: number;
}

export interface DynamicOfficeLayout {
  desks: DynamicDeskPlacement[];
  departments: DepartmentBand[];
  lounge: ZoneBounds;
  ownerDoor: WallDoorAnchor;
  meetingDoor: WallDoorAnchor;
  floor: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    width: number;
    depth: number;
    centerX: number;
    centerZ: number;
  };
  northWall: {
    z: number;
    ownerDoorX: number;
    posterX: number;
    whiteboardX: number;
    meetingDoorX: number;
  };
}

/**
 * Generates dynamic seat IDs from SEAT-01 up to maxCapacity (e.g. 5, 10, 20, 30).
 */
export function getSeatIdsForCapacity(maxCapacity: number): SeatId[] {
  const cap = Math.max(1, Math.min(100, Math.floor(maxCapacity || 10)));
  const ids: SeatId[] = [];
  for (let i = 1; i <= cap; i += 1) {
    ids.push(`SEAT-${String(i).padStart(2, "0")}`);
  }
  return ids;
}

export const ALL_SEAT_IDS: SeatId[] = getSeatIdsForCapacity(10);

const EMPLOYEE_DESK_WIDTH = 1.85;
const EMPLOYEE_DESK_DEPTH = 0.96;
const MANAGER_DESK_WIDTH = EMPLOYEE_DESK_WIDTH * 2; // Exactly 2x employee desk width (3.7)
const MANAGER_DESK_DEPTH = 1.05;

/**
 * Dynamically computes the entire Main 3D Virtual Office layout (v4):
 * - Unified 4-element North Wall (Left-to-Right):
 *     [Owner Office Door] | [Company Poster] | [Whiteboard] | [Meeting Room Door]
 * - Main floor removes the glass Owner box (Owner Suite is now a dedicated independent 3D room!)
 * - Every department column arranges employee desks in FACE-TO-FACE back-to-back paired islands:
 *     monitors placed back-to-back along the center spine, chairs on outer left/right facing each other!
 * - Department Manager sits at the front of their column at a 2x-wide desk oriented 90° perpendicular,
 *   facing South toward their face-to-face team.
 * - Shared Lounge sits cleanly South of the deepest department column.
 */
export function computeDynamicOfficeLayout(
  activeMembers: WorkspaceMember[],
  maxCapacity = 10
): DynamicOfficeLayout {
  const cap = Math.max(1, Math.min(100, Math.floor(maxCapacity || 10)));
  const allSeatIds = getSeatIdsForCapacity(cap);

  const occupiedSeatIds = new Set<string>();
  activeMembers.forEach((m) => {
    if (m.seat_id) occupiedSeatIds.add(m.seat_id);
  });

  // Group non-owner seated members by department
  const deptMap = new Map<
    string,
    { managers: WorkspaceMember[]; members: WorkspaceMember[] }
  >();

  activeMembers
    .filter((m) => m.role !== "owner" && m.seat_id !== null)
    .sort((a, b) => (a.seat_id || "").localeCompare(b.seat_id || ""))
    .forEach((m) => {
      const deptName = (m.department || "綜合部").trim() || "綜合部";
      const bucket = deptMap.get(deptName) ?? { managers: [], members: [] };
      if (m.role === "manager") {
        bucket.managers.push(m);
      } else {
        bucket.members.push(m);
      }
      deptMap.set(deptName, bucket);
    });

  // Remaining unoccupied formal seats up to maxCapacity
  const emptySeatIds = allSeatIds.filter((sid) => !occupiedSeatIds.has(sid));

  if (deptMap.size === 0 && emptySeatIds.length > 0) {
    deptMap.set("綜合部", { managers: [], members: [] });
  } else if (emptySeatIds.length > 0 && !deptMap.has("綜合部")) {
    deptMap.set("綜合部", { managers: [], members: [] });
  }

  const deptNames = Array.from(deptMap.keys()).sort((a, b) => {
    if (a === "綜合部") return 1;
    if (b === "綜合部") return -1;
    return a.localeCompare(b, "zh-Hant");
  });

  const deptCount = Math.max(1, deptNames.length);
  const colStride = 5.8; // Generous walking aisle between adjacent paired department islands
  const totalDeptSpan = (deptCount - 1) * colStride;
  const firstColX = -totalDeptSpan / 2;

  const desks: DynamicDeskPlacement[] = [];
  const departments: DepartmentBand[] = [];

  const northWallZ = -10.8;
  const managerStartZ = -5.1;
  const empStartZ = -2.25;
  const empRowStride = 2.18;

  let deepestDeptZ = 2.4;

  deptNames.forEach((deptName, colIdx) => {
    const colX = firstColX + colIdx * colStride;
    const group = deptMap.get(deptName) ?? { managers: [], members: [] };

    let localMaxZ = 1.6;

    // 1. Department Manager(s) at the very front of the column
    //    Width = 2x employee desk (3.7), oriented horizontally East-West (rotationY = 0),
    //    facing South (+Z) directly overlooking the face-to-face team!
    group.managers.forEach((mgr, mIdx) => {
      const mz = managerStartZ - mIdx * 2.35;
      desks.push({
        key: `mgr-${mgr.id}`,
        seatId: mgr.seat_id,
        member: mgr,
        variant: "manager",
        department: deptName,
        deskPos: [colX, 0, mz],
        chairPos: [colX, 0, mz - 1.05],
        spawnPos: [colX, mz - 1.2],
        rotationY: 0,
        width: MANAGER_DESK_WIDTH,
        depth: MANAGER_DESK_DEPTH,
      });
    });

    // 2. Face-to-Face Paired Employee Desks extending Southward along this department column:
    //    - Back edges & monitors touch along center spine `colX` (ex = colX ± 0.50)
    //    - Left employee sits on West outer side (cx = colX - 1.50), facing East (+X)
    //    - Right employee sits on East outer side (cx = colX + 1.50), facing West (-X)
    const empItems: { seatId: SeatId | null; member: WorkspaceMember | null }[] =
      group.members.map((m) => ({ seatId: m.seat_id, member: m }));

    if (deptName === "綜合部" && emptySeatIds.length > 0) {
      emptySeatIds.forEach((sid) => {
        empItems.push({ seatId: sid, member: null });
      });
    }

    empItems.forEach((item, idx) => {
      const isLeftSide = idx % 2 === 0;
      const row = Math.floor(idx / 2);
      const ez = empStartZ + row * empRowStride;

      // In DeskUnit3D local space: monitor is at -Z (back) facing +Z (chair side).
      // rotationY = -Math.PI / 2 rotates local -Z -> +X (center spine) and local +Z -> -X (West outer chair).
      // rotationY = +Math.PI / 2 rotates local -Z -> -X (center spine) and local +Z -> +X (East outer chair).
      const ex = isLeftSide ? colX - 0.50 : colX + 0.50;
      const cx = isLeftSide ? colX - 1.50 : colX + 1.50;
      const sx = isLeftSide ? colX - 1.62 : colX + 1.62;
      const rotY = isLeftSide ? -Math.PI / 2 : Math.PI / 2;

      localMaxZ = Math.max(localMaxZ, ez + 1.25);

      desks.push({
        key: item.member ? `emp-${item.member.id}` : `empty-${item.seatId}`,
        seatId: item.seatId,
        member: item.member,
        variant: "employee",
        department: deptName,
        deskPos: [ex, 0, ez],
        chairPos: [cx, 0, ez],
        spawnPos: [sx, ez],
        rotationY: rotY,
        width: EMPLOYEE_DESK_WIDTH,
        depth: EMPLOYEE_DESK_DEPTH,
      });
    });

    deepestDeptZ = Math.max(deepestDeptZ, localMaxZ);

    departments.push({
      name: deptName,
      centerX: colX,
      minX: colX - 2.35,
      maxX: colX + 2.35,
      minZ: managerStartZ - 1.8,
      maxZ: localMaxZ + 0.45,
    });
  });

  // Floor dimensions: always wide enough (>= 24.8) to host the 4-element North Wall cleanly
  const minHalfWidth = 12.6;
  const deptHalfWidth =
    deptCount > 0 ? totalDeptSpan / 2 + 4.4 : minHalfWidth;
  const halfWidth = Math.max(minHalfWidth, deptHalfWidth);

  const loungeMinZ = deepestDeptZ + 1.7;
  const loungeMaxZ = loungeMinZ + 5.6;

  const floorMinX = -halfWidth;
  const floorMaxX = halfWidth;
  const floorMinZ = northWallZ;
  const floorMaxZ = loungeMaxZ + 1.4;
  const centerX = (floorMinX + floorMaxX) / 2;

  // Shared Lounge Buffer Area placed cleanly South of deepest department column
  const loungeMinX = Math.max(floorMinX + 1.5, centerX - 9.5);
  const loungeMaxX = Math.min(floorMaxX - 1.5, centerX + 9.5);
  const lounge: ZoneBounds = {
    id: "lounge",
    label: "共享流動工位區 (Lounge)",
    minX: loungeMinX,
    maxX: loungeMaxX,
    minZ: loungeMinZ,
    maxZ: loungeMaxZ,
    teleportPos: [(loungeMinX + loungeMaxX) / 2, loungeMinZ + 2.8],
  };

  // Unified North Feature Wall Layout (strictly Left-to-Right):
  //   [Owner Office Door] | [Company Poster] | [Whiteboard] | [Meeting Room Door]
  const ownerDoorX = centerX - 9.0;
  const posterX = centerX - 3.15;
  const whiteboardX = centerX + 3.15;
  const meetingDoorX = centerX + 9.0;

  const ownerDoor: WallDoorAnchor = {
    pos: [ownerDoorX, 0, northWallZ + 0.16],
    triggerPos: [ownerDoorX, northWallZ + 1.3],
    returnPos: [ownerDoorX, northWallZ + 3.05],
    rotationY: 0,
  };

  const meetingDoor: WallDoorAnchor = {
    pos: [meetingDoorX, 0, northWallZ + 0.16],
    triggerPos: [meetingDoorX, northWallZ + 1.3],
    returnPos: [meetingDoorX, northWallZ + 3.05],
    rotationY: 0,
  };

  return {
    desks,
    departments,
    lounge,
    ownerDoor,
    meetingDoor,
    floor: {
      minX: floorMinX,
      maxX: floorMaxX,
      minZ: floorMinZ,
      maxZ: floorMaxZ,
      width: floorMaxX - floorMinX,
      depth: floorMaxZ - floorMinZ,
      centerX,
      centerZ: (floorMinZ + floorMaxZ) / 2,
    },
    northWall: {
      z: northWallZ,
      ownerDoorX,
      posterX,
      whiteboardX,
      meetingDoorX,
    },
  };
}

export function getMemberSpawnPosition(
  layout: DynamicOfficeLayout,
  member: WorkspaceMember
): [number, number] {
  if (member.role === "owner") {
    return layout.ownerDoor.returnPos;
  }
  const desk = layout.desks.find((d) => d.member?.id === member.id);
  if (desk) {
    return desk.spawnPos;
  }
  let hash = 0;
  for (let i = 0; i < member.id.length; i += 1) {
    hash = (hash * 31 + member.id.charCodeAt(i)) % 1000;
  }
  const spanX = Math.max(2, layout.lounge.maxX - layout.lounge.minX - 2.4);
  const spanZ = Math.max(1.5, layout.lounge.maxZ - layout.lounge.minZ - 2.2);
  const offsetX = ((hash % 7) / 6) * spanX;
  const offsetZ = (((hash >> 3) % 3) / 2) * spanZ;
  return [
    layout.lounge.minX + 1.2 + offsetX,
    layout.lounge.minZ + 1.1 + offsetZ,
  ];
}

export function detectDynamicZone(
  layout: DynamicOfficeLayout,
  x: number,
  z: number,
  inMeetingRoom: boolean,
  inOwnerOffice = false
): OfficeZone {
  if (inMeetingRoom) return "meeting_room";
  if (inOwnerOffice) return "owner_office";

  const { lounge } = layout;
  if (
    x >= lounge.minX &&
    x <= lounge.maxX &&
    z >= lounge.minZ &&
    z <= lounge.maxZ
  ) {
    return "lounge";
  }
  if (
    layout.departments.some(
      (d) => x >= d.minX && x <= d.maxX && z >= d.minZ && z <= d.maxZ
    )
  ) {
    return "desk";
  }
  return "hallway";
}

export function clampDynamicPosition(
  layout: DynamicOfficeLayout,
  x: number,
  z: number
): [number, number] {
  const pad = 0.85;
  return [
    Math.max(layout.floor.minX + pad, Math.min(layout.floor.maxX - pad, x)),
    Math.max(layout.floor.minZ + pad, Math.min(layout.floor.maxZ - pad, z)),
  ];
}

export function formatZoneLabel(zone: OfficeZone): string {
  switch (zone) {
    case "desk":
      return "部門辦公區";
    case "owner_office":
      return "老闆專屬辦公室";
    case "lounge":
      return "共享流動工位區";
    case "meeting_room":
      return "獨立會議室";
    case "hallway":
    default:
      return "大廳走道";
  }
}

export interface MeetingChairSlot {
  index: number;
  x: number;
  z: number;
  rotY: number;
  label: string;
  isHead?: boolean;
}

export interface MeetingRoomLayoutSpec {
  capacity: number;
  tableWidth: number;
  tableLength: number;
  tableCenterZ: number;
  roomWidth: number;
  roomDepth: number;
  northWallZ: number;
  southWallZ: number;
  roomCenterZ: number;
  exitDoor: {
    pos: [number, number, number];
    triggerPos: [number, number];
    returnPos: [number, number];
  };
  chairs: MeetingChairSlot[];
}

/**
 * Dynamically computes the Meeting Room table length, room bounds, left-wall exit door,
 * and chair slots from `capacity`:
 * - Odd capacity (e.g. 7): floor((N-1)/2) left + floor((N-1)/2) right + 1 head chair at far end (+Z)
 *   -> 7 people = 3 left + 3 right + 1 head (3+3+1)!
 * - Even capacity (e.g. 4, 6, 8, 10, 12): N/2 left + N/2 right symmetric!
 */
export function computeMeetingRoomLayout(
  capacity = 7
): MeetingRoomLayoutSpec {
  const cap = Math.max(2, Math.min(20, Math.floor(capacity || 7)));
  const isOdd = cap % 2 === 1;
  const sideCount = isOdd ? Math.floor((cap - 1) / 2) : cap / 2;

  const chairSpacing = 1.65;
  const tableWidth = 3.2;
  const tableLength = Math.max(3.6, sideCount * chairSpacing + 1.15);
  const tableCenterZ = 0.65;

  const startZ = tableCenterZ - ((sideCount - 1) * chairSpacing) / 2;
  const chairs: MeetingChairSlot[] = [];

  for (let i = 0; i < sideCount; i += 1) {
    const cz = startZ + i * chairSpacing;
    chairs.push({
      index: chairs.length,
      x: -(tableWidth / 2 + 0.85),
      z: cz,
      rotY: Math.PI / 2,
      label: `左側 ${i + 1} 號位`,
    });
    chairs.push({
      index: chairs.length,
      x: tableWidth / 2 + 0.85,
      z: cz,
      rotY: -Math.PI / 2,
      label: `右側 ${i + 1} 號位`,
    });
  }

  if (isOdd) {
    chairs.push({
      index: chairs.length,
      x: 0,
      z: tableCenterZ + tableLength / 2 + 0.92,
      rotY: Math.PI,
      label: "會議主位",
      isHead: true,
    });
  }

  const roomWidth = 15.6;
  const northWallZ = Math.min(-6.4, tableCenterZ - tableLength / 2 - 3.6);
  const southWallZ = Math.max(6.8, tableCenterZ + tableLength / 2 + 3.2);
  const roomDepth = southWallZ - northWallZ;
  const roomCenterZ = (northWallZ + southWallZ) / 2;

  return {
    capacity: cap,
    tableWidth,
    tableLength,
    tableCenterZ,
    roomWidth,
    roomDepth,
    northWallZ,
    southWallZ,
    roomCenterZ,
    exitDoor: {
      pos: [-roomWidth / 2 + 0.16, 0, tableCenterZ],
      triggerPos: [-roomWidth / 2 + 1.45, tableCenterZ],
      returnPos: [-roomWidth / 2 + 3.1, tableCenterZ],
    },
    chairs,
  };
}
