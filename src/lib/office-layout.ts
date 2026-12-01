import type { OfficeZone, SeatId } from "@/types/database";

export interface SeatAnchor {
  id: SeatId;
  label: string;
  deskPos: [number, number, number];
  chairPos: [number, number, number];
  spawnPos: [number, number];
  rotationY: number;
  row: "north" | "south";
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

// Office floor dimensions: X in [-14, 14], Z in [-10, 10]
export const OFFICE_BOUNDS = {
  minX: -13.2,
  maxX: 13.2,
  minZ: -9.2,
  maxZ: 9.2,
};

// 10 Dedicated Seat Anchors (Left & Center Work Area: X in [-11, 2.5], Z in [-7.5, 4])
export const SEAT_ANCHORS: SeatAnchor[] = [
  // Top Row (SEAT-01 ~ SEAT-05)
  {
    id: "SEAT-01",
    label: "座位 01",
    deskPos: [-10.2, 0, -5.8],
    chairPos: [-10.2, 0, -4.45],
    spawnPos: [-10.2, -4.2],
    rotationY: 0,
    row: "north",
  },
  {
    id: "SEAT-02",
    label: "座位 02",
    deskPos: [-7.1, 0, -5.8],
    chairPos: [-7.1, 0, -4.45],
    spawnPos: [-7.1, -4.2],
    rotationY: 0,
    row: "north",
  },
  {
    id: "SEAT-03",
    label: "座位 03",
    deskPos: [-4.0, 0, -5.8],
    chairPos: [-4.0, 0, -4.45],
    spawnPos: [-4.0, -4.2],
    rotationY: 0,
    row: "north",
  },
  {
    id: "SEAT-04",
    label: "座位 04",
    deskPos: [-0.9, 0, -5.8],
    chairPos: [-0.9, 0, -4.45],
    spawnPos: [-0.9, -4.2],
    rotationY: 0,
    row: "north",
  },
  {
    id: "SEAT-05",
    label: "座位 05",
    deskPos: [2.2, 0, -5.8],
    chairPos: [2.2, 0, -4.45],
    spawnPos: [2.2, -4.2],
    rotationY: 0,
    row: "north",
  },
  // Bottom Row (SEAT-06 ~ SEAT-10)
  {
    id: "SEAT-06",
    label: "座位 06",
    deskPos: [-10.2, 0, -0.4],
    chairPos: [-10.2, 0, 0.95],
    spawnPos: [-10.2, 1.2],
    rotationY: 0,
    row: "south",
  },
  {
    id: "SEAT-07",
    label: "座位 07",
    deskPos: [-7.1, 0, -0.4],
    chairPos: [-7.1, 0, 0.95],
    spawnPos: [-7.1, 1.2],
    rotationY: 0,
    row: "south",
  },
  {
    id: "SEAT-08",
    label: "座位 08",
    deskPos: [-4.0, 0, -0.4],
    chairPos: [-4.0, 0, 0.95],
    spawnPos: [-4.0, 1.2],
    rotationY: 0,
    row: "south",
  },
  {
    id: "SEAT-09",
    label: "座位 09",
    deskPos: [-0.9, 0, -0.4],
    chairPos: [-0.9, 0, 0.95],
    spawnPos: [-0.9, 1.2],
    rotationY: 0,
    row: "south",
  },
  {
    id: "SEAT-10",
    label: "座位 10",
    deskPos: [2.2, 0, -0.4],
    chairPos: [2.2, 0, 0.95],
    spawnPos: [2.2, 1.2],
    rotationY: 0,
    row: "south",
  },
];

export const ALL_SEAT_IDS: SeatId[] = SEAT_ANCHORS.map((s) => s.id);

// Shared Lounge Buffer Area (Bottom Left / Center: X in [-12.5, 3.2], Z in [3.2, 9.0])
export const LOUNGE_BOUNDS: ZoneBounds = {
  id: "lounge",
  label: "共享流動工位區 (Lounge)",
  minX: -12.5,
  maxX: 3.2,
  minZ: 3.2,
  maxZ: 9.0,
  teleportPos: [-4.5, 6.2],
};

// Meeting Room Area (Right Wing: X in [5.0, 13.2], Z in [-8.8, 8.8])
export const MEETING_ROOM_BOUNDS: ZoneBounds = {
  id: "meeting_room",
  label: "多人會議室",
  minX: 5.0,
  maxX: 13.2,
  minZ: -8.8,
  maxZ: 8.8,
  teleportPos: [9.0, 1.8],
};

export function getSeatAnchor(seatId: SeatId | null | undefined): SeatAnchor | null {
  if (!seatId) return null;
  return SEAT_ANCHORS.find((s) => s.id === seatId) ?? null;
}

/**
 * Returns deterministic spawn coordinates for a member.
 * Dedicated seat -> seat chair position.
 * No seat (NULL) -> spread nicely inside the Shared Lounge Buffer!
 */
export function getInitialSpawnPosition(
  seatId: SeatId | null | undefined,
  memberId: string
): [number, number] {
  const anchor = getSeatAnchor(seatId);
  if (anchor) {
    return anchor.spawnPos;
  }
  // Spread unassigned members cleanly across the Lounge tables/sofas
  let hash = 0;
  for (let i = 0; i < memberId.length; i += 1) {
    hash = (hash * 31 + memberId.charCodeAt(i)) % 1000;
  }
  const loungeSpots: [number, number][] = [
    [-8.8, 6.0],
    [-6.2, 6.8],
    [-3.5, 5.8],
    [-0.8, 6.7],
    [1.4, 5.9],
    [-7.5, 4.8],
    [-2.0, 4.9],
  ];
  return loungeSpots[hash % loungeSpots.length];
}

export function detectZone(x: number, z: number): OfficeZone {
  if (
    x >= MEETING_ROOM_BOUNDS.minX &&
    x <= MEETING_ROOM_BOUNDS.maxX &&
    z >= MEETING_ROOM_BOUNDS.minZ &&
    z <= MEETING_ROOM_BOUNDS.maxZ
  ) {
    return "meeting_room";
  }
  if (
    x >= LOUNGE_BOUNDS.minX &&
    x <= LOUNGE_BOUNDS.maxX &&
    z >= LOUNGE_BOUNDS.minZ &&
    z <= LOUNGE_BOUNDS.maxZ
  ) {
    return "lounge";
  }
  if (x >= -12.5 && x <= 3.8 && z >= -8.0 && z <= 2.4) {
    return "desk";
  }
  return "hallway";
}

export function formatZoneLabel(zone: OfficeZone): string {
  switch (zone) {
    case "desk":
      return "專屬辦公區";
    case "lounge":
      return "共享流動工位區";
    case "meeting_room":
      return "多人會議室";
    case "hallway":
      return "走廊通道";
  }
}

export function clampPosition(x: number, z: number): [number, number] {
  return [
    Math.max(OFFICE_BOUNDS.minX, Math.min(OFFICE_BOUNDS.maxX, x)),
    Math.max(OFFICE_BOUNDS.minZ, Math.min(OFFICE_BOUNDS.maxZ, z)),
  ];
}
