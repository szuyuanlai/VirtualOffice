import type {
  DepartmentConfig,
  OfficeZone,
  SeatId,
  WorkspaceMember,
} from "@/types/database";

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
  id: string;
  name: string;
  deskCount: number;
  centerX: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface DepartmentSeatRange {
  id: string;
  name: string;
  desk_count: number;
  managerSeatId: SeatId;
  seatIds: SeatId[];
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

export interface WestWallScreenAnchor {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
}

export interface DynamicOfficeLayout {
  desks: DynamicDeskPlacement[];
  departments: DepartmentBand[];
  departmentRanges: DepartmentSeatRange[];
  totalDepartmentCapacity: number;
  lounge: ZoneBounds;
  ownerDoor: WallDoorAnchor;
  meetingDoor: WallDoorAnchor;
  westWallScreen: WestWallScreenAnchor;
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
 * Generates dynamic seat IDs from SEAT-01 up to maxCapacity (e.g. 6, 10, 20, 30).
 */
export function getSeatIdsForCapacity(maxCapacity: number): SeatId[] {
  const cap = Math.max(1, Math.min(100, Math.floor(maxCapacity || 6)));
  const ids: SeatId[] = [];
  for (let i = 1; i <= cap; i += 1) {
    ids.push(`SEAT-${String(i).padStart(2, "0")}`);
  }
  return ids;
}

export const ALL_SEAT_IDS: SeatId[] = getSeatIdsForCapacity(10);

/** Preset even employee desk counts per department (paired face-to-face + 1 front Manager Desk). */
export const EVEN_EMPLOYEE_DESK_OPTIONS = [2, 4, 6, 8, 10, 12] as const;

/**
 * Normalizes a department's employee desk count to an EVEN integer in [2, 28].
 * Guarantees perfectly symmetric left-right face-to-face pairs with zero orphan desks.
 */
export function normalizeEvenEmployeeCount(rawEmployees: number): number {
  const safe = Number.isFinite(rawEmployees) ? rawEmployees : 6;
  const clamped = Math.max(2, Math.min(28, safe));
  return Math.min(28, Math.max(2, Math.ceil(clamped / 2) * 2));
}

/**
 * Converts any raw total department desk count into `1 Manager Desk + EVEN Employee Desks` (odd >= 3).
 */
export function normalizeDepartmentDeskCount(rawTotalDesks: number): number {
  const safe = Number.isFinite(rawTotalDesks) ? rawTotalDesks : 7;
  const emp = normalizeEvenEmployeeCount(Math.max(2, safe - 1));
  return emp + 1;
}

/** Returns the even number of employee desks behind the 1 front Manager Desk. */
export function getEmployeeDeskCount(totalDesks: number): number {
  return Math.max(2, normalizeDepartmentDeskCount(totalDesks) - 1);
}

/**
 * Normalizes `workspaces.departments_config` with safe fallback when legacy workspaces have no JSON config yet.
 * Enforces every department having `EVEN employee desks (>= 2) + 1 Manager Desk`.
 */
export function normalizeDepartmentsConfig(
  rawConfig?: DepartmentConfig[] | null,
  fallbackCapacity = 7
): DepartmentConfig[] {
  if (Array.isArray(rawConfig) && rawConfig.length > 0) {
    const cleaned = rawConfig.map((d, idx) => ({
      id: (d?.id || `dept-${idx + 1}`).trim() || `dept-${idx + 1}`,
      name: (d?.name || `部門 ${idx + 1}`).trim() || `部門 ${idx + 1}`,
      desk_count: normalizeDepartmentDeskCount(Number(d?.desk_count) || 7),
    }));
    if (cleaned.length > 0) return cleaned;
  }
  return [
    {
      id: "dept-1",
      name: "綜合部",
      desk_count: normalizeDepartmentDeskCount(fallbackCapacity || 7),
    },
  ];
}

/**
 * Computes contiguous SEAT-XX ranges per department in order.
 * Slot 0 of each department is its front 2x-wide Manager Desk; Slots 1..N-1 are face-to-face Employee Desks.
 */
export function buildDepartmentSeatRanges(
  departments: DepartmentConfig[]
): {
  totalCapacity: number;
  ranges: DepartmentSeatRange[];
  seatToDept: Map<SeatId, DepartmentConfig>;
} {
  let cursor = 1;
  const ranges: DepartmentSeatRange[] = [];
  const seatToDept = new Map<SeatId, DepartmentConfig>();

  for (const dept of departments) {
    const seatIds: SeatId[] = [];
    for (let i = 0; i < dept.desk_count; i += 1) {
      const sid = `SEAT-${String(cursor).padStart(2, "0")}`;
      cursor += 1;
      seatIds.push(sid);
      seatToDept.set(sid, dept);
    }
    ranges.push({
      id: dept.id,
      name: dept.name,
      desk_count: dept.desk_count,
      managerSeatId: seatIds[0],
      seatIds,
    });
  }

  return {
    totalCapacity: Math.max(1, cursor - 1),
    ranges,
    seatToDept,
  };
}

const EMPLOYEE_DESK_WIDTH = 1.85;
const EMPLOYEE_DESK_DEPTH = 0.96;
const MANAGER_DESK_WIDTH = EMPLOYEE_DESK_WIDTH * 2; // Exactly 2x employee desk width (3.7)
const MANAGER_DESK_DEPTH = 1.05;

/**
 * Dynamically computes the Main 3D Virtual Office layout (v5):
 * - Strictly 1 Column = 1 Department from `departments_config`!
 * - Renders EVERY department's full `desk_count` physical desks (even empty ones with "空位" nameplates):
 *     - Slot 0: Front 2x-wide horizontal Manager Desk facing South (+Z) toward the team
 *     - Slots 1..(desk_count-1): Face-to-face back-to-back paired Employee Desks behind it
 * - Unified 4-element North Wall (Left-to-Right):
 *     [Owner Office Door] | [Company Poster] | [Whiteboard] | [Meeting Room Door]
 *   with Top Customizable Company Name Signboard above Poster & Whiteboard!
 * - West-Wall 16:9 Large Multimedia Screen (image or looping video).
 * - Owner Private Office is independent behind North-Left door and does NOT consume department desks.
 */
export function computeDynamicOfficeLayout(
  activeMembers: WorkspaceMember[],
  maxCapacity = 6,
  departmentsConfig?: DepartmentConfig[] | null
): DynamicOfficeLayout {
  const normalizedDepts = normalizeDepartmentsConfig(
    departmentsConfig,
    maxCapacity
  );
  const { totalCapacity, ranges } = buildDepartmentSeatRanges(normalizedDepts);

  // Build quick lookup from seat_id -> active non-owner member
  const memberBySeat = new Map<SeatId, WorkspaceMember>();
  activeMembers.forEach((m) => {
    if (m.role !== "owner" && m.seat_id) {
      memberBySeat.set(m.seat_id, m);
    }
  });

  const deptCount = ranges.length;
  const colStride = 5.9; // Generous walking aisle between adjacent paired department columns
  const totalDeptSpan = (deptCount - 1) * colStride;
  const firstColX = -totalDeptSpan / 2;

  const desks: DynamicDeskPlacement[] = [];
  const departments: DepartmentBand[] = [];

  const northWallZ = -11.0;
  const managerStartZ = -4.6;
  const empStartZ = -1.7;
  const empRowStride = 2.18;

  let deepestDeptZ = 2.6;

  ranges.forEach((range, colIdx) => {
    const colX = firstColX + colIdx * colStride;
    let localMaxZ = managerStartZ + 1.4;

    // 1. Slot 0: Front 2x-wide horizontal Manager Desk facing South (+Z)
    const mgrSeatId = range.seatIds[0];
    const mgrMember = memberBySeat.get(mgrSeatId) ?? null;
    desks.push({
      key: `dept-${range.id}-seat-${mgrSeatId}`,
      seatId: mgrSeatId,
      member: mgrMember,
      variant: "manager",
      department: range.name,
      deskPos: [colX, 0, managerStartZ],
      chairPos: [colX, 0, managerStartZ - 1.05],
      spawnPos: [colX, managerStartZ - 1.2],
      rotationY: 0,
      width: MANAGER_DESK_WIDTH,
      depth: MANAGER_DESK_DEPTH,
    });

    // 2. Remaining Slots (1..desk_count-1): Face-to-Face Back-to-Back Paired Employee Desks
    const empSeatIds = range.seatIds.slice(1);
    empSeatIds.forEach((sid, idx) => {
      const isLeftSide = idx % 2 === 0;
      const row = Math.floor(idx / 2);
      const ez = empStartZ + row * empRowStride;

      const ex = isLeftSide ? colX - 0.5 : colX + 0.5;
      const cx = isLeftSide ? colX - 1.5 : colX + 1.5;
      const sx = isLeftSide ? colX - 1.62 : colX + 1.62;
      const rotY = isLeftSide ? -Math.PI / 2 : Math.PI / 2;

      localMaxZ = Math.max(localMaxZ, ez + 1.28);

      desks.push({
        key: `dept-${range.id}-seat-${sid}`,
        seatId: sid,
        member: memberBySeat.get(sid) ?? null,
        variant: "employee",
        department: range.name,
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
      id: range.id,
      name: range.name,
      deskCount: range.desk_count,
      centerX: colX,
      minX: colX - 2.35,
      maxX: colX + 2.35,
      minZ: managerStartZ - 1.85,
      maxZ: localMaxZ + 1.55,
    });
  });

  // Floor dimensions: always wide enough (>= 25.4) for 4-element North Wall + West Multimedia Screen clearance
  const minHalfWidth = 12.8;
  const deptHalfWidth = totalDeptSpan / 2 + 5.2;
  const halfWidth = Math.max(minHalfWidth, deptHalfWidth);

  const loungeMinZ = deepestDeptZ + 2.65;
  const loungeMaxZ = loungeMinZ + 5.6;

  const floorMinX = -halfWidth;
  const floorMaxX = halfWidth;
  const floorMinZ = northWallZ;
  const floorMaxZ = loungeMaxZ + 1.5;
  const centerX = (floorMinX + floorMaxX) / 2;
  const centerZ = (floorMinZ + floorMaxZ) / 2;

  // Shared Lounge Buffer Area placed cleanly South of deepest department column
  const loungeMinX = Math.max(floorMinX + 1.8, centerX - 9.5);
  const loungeMaxX = Math.min(floorMaxX - 1.8, centerX + 9.5);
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
    triggerPos: [ownerDoorX, northWallZ + 0.85],
    returnPos: [ownerDoorX, northWallZ + 4.1],
    rotationY: 0,
  };

  const meetingDoor: WallDoorAnchor = {
    pos: [meetingDoorX, 0, northWallZ + 0.16],
    triggerPos: [meetingDoorX, northWallZ + 0.85],
    returnPos: [meetingDoorX, northWallZ + 4.1],
    rotationY: 0,
  };

  // Large 16:9 Multimedia Screen centered on the West (Left) Wall
  const screenWidth = Math.min(8.4, Math.max(6.4, (floorMaxZ - floorMinZ) * 0.44));
  const screenHeight = Number(((screenWidth * 9) / 16).toFixed(2));
  const westWallScreen: WestWallScreenAnchor = {
    x: floorMinX + 0.12,
    y: 2.75,
    z: Math.min(centerZ, (northWallZ + loungeMinZ) / 2 + 1.0),
    width: screenWidth,
    height: screenHeight,
  };

  return {
    desks,
    departments,
    departmentRanges: ranges,
    totalDepartmentCapacity: totalCapacity,
    lounge,
    ownerDoor,
    meetingDoor,
    westWallScreen,
    floor: {
      minX: floorMinX,
      maxX: floorMaxX,
      minZ: floorMinZ,
      maxZ: floorMaxZ,
      width: floorMaxX - floorMinX,
      depth: floorMaxZ - floorMinZ,
      centerX,
      centerZ,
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
  const desk = layout.desks.find(
    (d) =>
      d.member?.id === member.id ||
      (member.seat_id && d.seatId === member.seat_id)
  );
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
