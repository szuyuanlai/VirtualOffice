import * as THREE from "three";
import type { FloorStyle } from "@/types/database";
import {
  adjustHexBrightness,
  isDarkColor,
  normalizeHexColor,
} from "./office-theme";

/**
 * Generates a bright, true-to-color repeatable procedural floor CanvasTexture
 * built directly around ANY owner-selected Hex color (`baseHex`), overlaid with
 * refined architectural tile grout lines and subtle alternating tile sheen.
 * Designed to pair with `metalness <= 0.05` so custom colors never render black.
 */
export function buildCustomColorFloorTexture(
  baseHex: string,
  repeatX = 12,
  repeatY = 10
): THREE.CanvasTexture {
  const safeHex = normalizeHexColor(baseHex, "#f1f5f9");
  const dark = isDarkColor(safeHex);
  const altTileHex = adjustHexBrightness(safeHex, dark ? 7 : -5);
  const groutHex = adjustHexBrightness(safeHex, dark ? 22 : -24);
  const bevelRgba = dark
    ? "rgba(255, 255, 255, 0.14)"
    : "rgba(255, 255, 255, 0.52)";
  const grainRgba = dark
    ? "rgba(255, 255, 255, 0.04)"
    : "rgba(15, 23, 42, 0.035)";

  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    // 1. Exact owner-chosen base fill
    ctx.fillStyle = safeHex;
    ctx.fillRect(0, 0, 512, 512);

    // 2. Ultra-subtle alternating 2x2 architectural tile sheen
    ctx.fillStyle = altTileHex;
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillRect(256, 256, 256, 256);

    // 3. Delicate organic texture lines so surface feels tactile, never flat plastic
    ctx.strokeStyle = grainRgba;
    ctx.lineWidth = 1.5;
    for (let y = 18; y < 512; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(170, y + 3, 340, y - 3, 512, y);
      ctx.stroke();
    }

    // 4. Crisp architectural tile grout lines
    ctx.strokeStyle = groutHex;
    ctx.lineWidth = 3.5;
    ctx.strokeRect(2, 2, 252, 252);
    ctx.strokeRect(258, 2, 252, 252);
    ctx.strokeRect(2, 258, 252, 252);
    ctx.strokeRect(258, 258, 252, 252);

    // 5. Subtle inner bevel highlight
    ctx.strokeStyle = bevelRgba;
    ctx.lineWidth = 1.25;
    ctx.strokeRect(6, 6, 244, 244);
    ctx.strokeRect(262, 6, 244, 244);
    ctx.strokeRect(6, 262, 244, 244);
    ctx.strokeRect(262, 262, 244, 244);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(Math.max(2, repeatX), Math.max(2, repeatY));
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates bright, unmistakable repeatable procedural CanvasTextures for each FloorStyle:
 * - light_tile: Modern light-gray architectural tile (#e5e9f0) with crisp grout lines
 * - warm_wood: Warm natural light oak wood planks (#d8b894) with organic wood grain lines
 * - marble: Luminous white marble (#f3f5f8) with delicate light-gray veining
 */
export function buildFloorTexture(
  floorStyle: FloorStyle = "light_tile",
  repeatX = 12,
  repeatY = 10
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    if (floorStyle === "warm_wood") {
      // Bright warm oak wood base (#d8b894)
      ctx.fillStyle = "#d8b894";
      ctx.fillRect(0, 0, 512, 512);

      const plankH = 64;
      const shades = ["#dec09d", "#d8b894", "#e3c8a7", "#d1ae87"];
      for (let row = 0; row < 8; row += 1) {
        const y = row * plankH;
        ctx.fillStyle = shades[row % shades.length];
        ctx.fillRect(0, y, 512, plankH);

        // Organic wood grain lines
        ctx.strokeStyle = "rgba(138, 94, 48, 0.22)";
        ctx.lineWidth = 2;
        for (let g = 0; g < 5; g += 1) {
          ctx.beginPath();
          const gy = y + 9 + g * 11;
          ctx.moveTo(0, gy);
          ctx.bezierCurveTo(170, gy + 5, 340, gy - 5, 512, gy);
          ctx.stroke();
        }

        // Subtle lighter highlight grain
        ctx.strokeStyle = "rgba(255, 245, 230, 0.25)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, y + 24);
        ctx.bezierCurveTo(180, y + 20, 350, y + 28, 512, y + 24);
        ctx.stroke();

        // Plank seams
        ctx.fillStyle = "rgba(116, 78, 39, 0.32)";
        ctx.fillRect(0, y + plankH - 2, 512, 2);

        const jointX = (row * 192 + 96) % 512;
        ctx.fillRect(jointX, y, 2.5, plankH);
      }
    } else if (floorStyle === "marble") {
      // Luminous bright white marble base (#f3f5f8)
      ctx.fillStyle = "#f3f5f8";
      ctx.fillRect(0, 0, 512, 512);

      // Soft cloudy mineral patches
      const grad1 = ctx.createRadialGradient(160, 150, 20, 200, 200, 280);
      grad1.addColorStop(0, "rgba(203, 213, 225, 0.42)");
      grad1.addColorStop(1, "rgba(243, 245, 248, 0)");
      ctx.fillStyle = grad1;
      ctx.fillRect(0, 0, 512, 512);

      const grad2 = ctx.createRadialGradient(390, 380, 15, 380, 360, 220);
      grad2.addColorStop(0, "rgba(186, 199, 216, 0.35)");
      grad2.addColorStop(1, "rgba(243, 245, 248, 0)");
      ctx.fillStyle = grad2;
      ctx.fillRect(0, 0, 512, 512);

      // Delicate light-gray marble veins (primary + secondary)
      ctx.strokeStyle = "rgba(148, 163, 184, 0.52)";
      ctx.lineWidth = 3.2;
      const primaryVeins = [
        [0, 95, 130, 165, 295, 118, 512, 225],
        [30, 480, 175, 330, 340, 385, 512, 255],
        [0, 310, 115, 270, 245, 405, 420, 512],
      ];
      primaryVeins.forEach(([x0, y0, x1, y1, x2, y2, x3, y3]) => {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.bezierCurveTo(x1, y1, x2, y2, x3, y3);
        ctx.stroke();
      });

      ctx.strokeStyle = "rgba(176, 189, 206, 0.42)";
      ctx.lineWidth = 1.6;
      const fineVeins = [
        [85, 0, 145, 95, 220, 65, 340, 180],
        [240, 210, 310, 260, 390, 230, 512, 340],
      ];
      fineVeins.forEach(([x0, y0, x1, y1, x2, y2, x3, y3]) => {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.bezierCurveTo(x1, y1, x2, y2, x3, y3);
        ctx.stroke();
      });

      // Refined large-format marble slab grout
      ctx.strokeStyle = "rgba(148, 163, 184, 0.42)";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(1.5, 1.5, 253, 253);
      ctx.strokeRect(257.5, 1.5, 253, 253);
      ctx.strokeRect(1.5, 257.5, 253, 253);
      ctx.strokeRect(257.5, 257.5, 253, 253);
    } else {
      // Modern bright light-gray tile (#e5e9f0) with crisp grout lines
      ctx.fillStyle = "#e5e9f0";
      ctx.fillRect(0, 0, 512, 512);

      // Subtle checkerboard sheen variation for architectural depth
      ctx.fillStyle = "#edf1f7";
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillRect(256, 256, 256, 256);

      // Crisp tile grout lines
      ctx.strokeStyle = "#c2cddb";
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, 252, 252);
      ctx.strokeRect(258, 2, 252, 252);
      ctx.strokeRect(2, 258, 252, 252);
      ctx.strokeRect(258, 258, 252, 252);

      // Subtle inner bevel highlight
      ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(6, 6, 244, 244);
      ctx.strokeRect(262, 6, 244, 244);
      ctx.strokeRect(6, 262, 244, 244);
      ctx.strokeRect(262, 262, 244, 244);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(Math.max(2, repeatX), Math.max(2, repeatY));
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export function getFloorFallbackColor(floorStyle: FloorStyle = "light_tile"): string {
  switch (floorStyle) {
    case "warm_wood":
      return "#d8b894";
    case "marble":
      return "#f3f5f8";
    case "light_tile":
    default:
      return "#e5e9f0";
  }
}
