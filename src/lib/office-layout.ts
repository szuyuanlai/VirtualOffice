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

export interface OwnerSuiteBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  doorZ: number;
  teleportPos: [number, number];
}

export interface MeetingDoorAnchor {
  pos: [number, number, number];
  triggerPos: [number, number];
  returnPos: [number, number];
  rotationY: number;
}

export interface DynamicOfficeLayout {
  desks: DynamicDeskPlacement[];
  departments: DepartmentBand[];
  ownerSuite: OwnerSuiteBounds;
  lounge: ZoneBounds;
  meetingDoor: MeetingDoorAnchor;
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
    posterX: number;
    whiteboardX: number;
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

// Legacy constant kept for quick fallbacks
export const ALL_SEAT_IDS: SeatId[] = getSeatIdsForCapacity(10);

const EMPLOYEE_DESK_WIDTH = 1.85;
const EMPLOYEE_DESK_DEPTH = 0.96;
const MANAGER_DESK_WIDTH = EMPLOYEE_DESK_WIDTH * 2; // Exactly 2x employee desk width (3.7)
const MANAGER_DESK_DEPTH = 1.05;
const OWNER_DESK_WIDTH = 3.1;
const OWNER_DESK_DEPTH = 1.25;

/**
 * Dynamically computes the entire 3D Virtual Office layout:
 * - Northeast Glass-Walled Private Owner Office (`role === 'owner'`)
 * - One dedicated Column per Department with 2x-wide Perpendicular Manager Desk at front
 *   and auto-extending longitudinal Employee Desks behind it
 * - Empty formal seats up to `maxCapacity` displayed cleanly with "空位" nameplates
 * - Shared Lounge Buffer placed South of the deepest department column
 * - Prominent East-Wall Meeting Room Door (replacing the old open meeting room)
 */
export function computeDynamicOfficeLayout(
  activeMembers: WorkspaceMember[],
  maxCapacity = 10
): DynamicOfficeLayout {
  const cap = Math.max(1, Math.min(100, Math.floor(maxCapacity || 10)));
  const allSeatIds = getSeatIdsForCapacity(cap);

  const owners = activeMembers
    .filter((m) => m.role === "owner")
    .sort((a, b) => a.joined_at.localeCompare(b.joined_at));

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

  // Ensure at least one department column exists for open seats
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

  // Layout parameters
  const colStride = 5.4; // Generous aisle between 3.7-wide perpendicular manager desks
  const deptCount = Math.max(1, deptNames.length);
  const firstColX = -10.0;
  const desks: DynamicDeskPlacement[] = [];
  const departments: DepartmentBand[] = [];

  const northWallZ = -10.2;
  const managerStartZ = -4.8;
  const empStartZ = -1.7;
  const empRowStride = 2.45;

  let deepestDeptZ = 2.2;

  deptNames.forEach((deptName, colIdx) => {
    const colX = firstColX + colIdx * colStride;
    const group = deptMap.get(deptName) ?? { managers: [], members: [] };

    let localMaxZ = 1.6;

    // 1. Place Department Manager(s) at the very front of the column
    //    Width = 2x employee desk, placed horizontally East-West (rotationY = 0),
    //    90° perpendicular to the longitudinal employee desks behind them, facing South (+Z) toward team!
    group.managers.forEach((mgr, mIdx) => {
      const mz = managerStartZ - mIdx * 2.4;
      desks.push({
        key: `mgr-${mgr.id}`,
        seatId: mgr.seat_id,
        member: mgr,
        variant: "manager",
        department: deptName,
        deskPos: [colX, 0, mz],
        chairPos: [colX, 0, mz - 1.05],
        spawnPos: [colX, mz - 1.2],
        rotationY: 0, // Facing South toward employees
        width: MANAGER_DESK_WIDTH,
        depth: MANAGER_DESK_DEPTH,
      });
    });

    // 2. Place Employee Desks extending Southward along this department column
    //    Oriented 90° perpendicular (rotationY = Math.PI / 2) to the manager desk!
    const empItems: { seatId: SeatId | null; member: WorkspaceMember | null }[] =
      group.members.map((m) => ({ seatId: m.seat_id, member: m }));

    // Append empty formal seats to the '綜合部' column (splitting evenly if huge)
    if (deptName === "綜合部" && emptySeatIds.length > 0) {
      emptySeatIds.forEach((sid) => {
        empItems.push({ seatId: sid, member: null });
      });
    }

    // If a single department (especially empty seats at capacity 20/30) has > 6 items,
    // arrange into twin longitudinal sub-rows under the column banner so floor stays well-proportioned!
    const useTwinSubColumns = empItems.length > 6;

    empItems.forEach((item, idx) => {
      let ex: number;
      let ez: number;
      let cx: number;
      let sx: number;
      let rotY: number;

      if (useTwinSubColumns) {
        const isLeftSub = idx % 2 === 0;
        const row = Math.floor(idx / 2);
        ez = empStartZ + row * empRowStride;
        if (isLeftSub) {
          ex = colX - 1.15;
          cx = colX - 0.35;
          sx = colX - 0.2;
          rotY = Math.PI / 2; // Facing East toward aisle (90° to manager)
        } else {
          ex = colX + 1.15;
          cx = colX + 0.35;
          sx = colX + 0.2;
          rotY = -Math.PI / 2; // Facing West toward aisle (90° to manager)
        }
      } else {
        ez = empStartZ + idx * empRowStride;
        ex = colX - 0.45;
        cx = colX + 0.55;
        sx = colX + 0.72;
        rotY = Math.PI / 2; // 90° perpendicular to horizontal Manager desk
      }

      localMaxZ = Math.max(localMaxZ, ez + 1.35);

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
      minZ: managerStartZ - 1.85,
      maxZ: localMaxZ + 0.4,
    });
  });

  // 3. Northeast Glass-Walled Private Owner Office (老闆專屬獨立辦公室)
  const lastDeptRightX =
    firstColX + (deptCount - 1) * colStride + 2.4;
  const ownerSuiteMinX = Math.max(4.6, lastDeptRightX + 1.6);
  const ownerSuiteWidth = Math.max(6.8, owners.length * 4.2 + 2.4);
  const ownerSuiteMaxX = ownerSuiteMinX + ownerSuiteWidth;
  const ownerSuiteMinZ = -9.4;
  const ownerSuiteMaxZ = -2.6;
  const ownerCenterX = (ownerSuiteMinX + ownerSuiteMaxX) / 2;

  const ownerList = owners.length > 0 ? owners : [null];
  ownerList.forEach((owner, idx) => {
    const offset = (idx - (ownerList.length - 1) / 2) * 3.9;
    const ox = ownerCenterX + offset;
    const oz = -6.0;
    desks.push({
      key: owner ? `owner-${owner.id}` : "owner-suite-empty",
      seatId: owner?.seat_id ?? null,
      member: owner,
      variant: "owner",
      department: "老闆獨立辦公室",
      deskPos: [ox, 0, oz],
      chairPos: [ox, 0, oz - 1.15],
      spawnPos: [ox, oz - 1.3],
      rotationY: 0,
      width: OWNER_DESK_WIDTH,
      depth: OWNER_DESK_DEPTH,
    });
  });

  const ownerSuite: OwnerSuiteBounds = {
    minX: ownerSuiteMinX,
    maxX: ownerSuiteMaxX,
    minZ: ownerSuiteMinZ,
    maxZ: ownerSuiteMaxZ,
    doorZ: -4.2,
    teleportPos: [ownerCenterX, -4.2],
  };

  // 4. Shared Lounge Buffer Area placed cleanly South of deepest department column
  const loungeMinZ = deepestDeptZ + 1.6;
  const loungeMaxZ = loungeMinZ + 5.6;
  const floorMinX = firstColX - 4.2;
  const floorMaxX = ownerSuiteMaxX + 1.6;
  const floorMinZ = northWallZ;
  const floorMaxZ = loungeMaxZ + 1.4;

  const loungeMinX = floorMinX + 1.4;
  const loungeMaxX = Math.max(ownerSuiteMinX - 1.4, loungeMinX + 11.5);
  const lounge: ZoneBounds = {
    id: "lounge",
    label: "共享流動工位區 (Lounge)",
    minX: loungeMinX,
    maxX: loungeMaxX,
    minZ: loungeMinZ,
    maxZ: loungeMaxZ,
    teleportPos: [(loungeMinX + loungeMaxX) / 2, loungeMinZ + 2.8],
  };

  // 5. East-Wall Prominent Meeting Room Door (South of Owner Suite)
  const doorZ = Math.max(1.2, (ownerSuiteMaxZ + loungeMinZ) / 2);
  const meetingDoor: MeetingDoorAnchor = {
    pos: [floorMaxX - 0.16, 0, doorZ],
    triggerPos: [floorMaxX - 1.35, doorZ],
    returnPos: [floorMaxX - 3.3, doorZ],
    rotationY: -Math.PI / 2,
  };

  // Center North Wall Poster Frame & Whiteboard cleanly above the open work floor
  const openWallCenterX = (floorMinX + ownerSuiteMinX) / 2;

  return {
    desks,
    departments,
    ownerSuite,
    lounge,
    meetingDoor,
    floor: {
      minX: floorMinX,
      maxX: floorMaxX,
      minZ: floorMinZ,
      maxZ: floorMaxZ,
      width: floorMaxX - floorMinX,
      depth: floorMaxZ - floorMinZ,
      centerX: (floorMinX + floorMaxX) / 2,
      centerZ: (floorMinZ + floorMaxZ) / 2,
    },
    northWall: {
      z: northWallZ,
      posterX: openWallCenterX - 3.15,
      whiteboardX: openWallCenterX + 3.15,
    },
  };
}

export function getMemberSpawnPosition(
  layout: DynamicOfficeLayout,
  member: WorkspaceMember
): [number, number] {
  const desk = layout.desks.find((d) => d.member?.id === member.id);
  if (desk) {
    return desk.spawnPos;
  }
  // Spread Lounge members smoothly inside the dynamic Lounge area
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
  inMeetingRoom: boolean
): OfficeZone {
  if (inMeetingRoom) return "meeting_room";

  const { ownerSuite, lounge } = layout;
  if (
    x >= ownerSuite.minX &&
    x <= ownerSuite.maxX &&
    z >= ownerSuite.minZ &&
    z <= ownerSuite.maxZ
  ) {
    return "owner_office";
  }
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
  const pad = 0.8;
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
      return "老闆獨立辦公室";
    case "lounge":
      return "共享流動工位區";
    case "meeting_room":
      return "獨立會議室";
    case "hallway":
      return "走廊通道";
  }
}
