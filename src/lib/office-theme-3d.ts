import * as THREE from "three";
import type { FloorStyle } from "@/types/database";

/**
 * Generates crisp repeatable procedural CanvasTexture for the selected FloorStyle.
 * Kept separate from pure palette options so non-3D routes (e.g. /admin) do not bundle Three.js.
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
      ctx.fillStyle = "#e3cca8";
      ctx.fillRect(0, 0, 512, 512);

      const plankH = 64;
      const shades = ["#e6d1b0", "#dfc59e", "#ead7b9", "#d9bc92"];
      for (let row = 0; row < 8; row += 1) {
        const y = row * plankH;
        ctx.fillStyle = shades[row % shades.length];
        ctx.fillRect(0, y, 512, plankH);

        ctx.strokeStyle = "rgba(139, 98, 56, 0.14)";
        ctx.lineWidth = 2;
        for (let g = 0; g < 5; g += 1) {
          ctx.beginPath();
          const gy = y + 10 + g * 11;
          ctx.moveTo(0, gy);
          ctx.bezierCurveTo(170, gy + 4, 340, gy - 4, 512, gy);
          ctx.stroke();
        }

        ctx.fillStyle = "rgba(110, 77, 42, 0.24)";
        ctx.fillRect(0, y + plankH - 2, 512, 2);

        const jointX = (row * 192 + 96) % 512;
        ctx.fillRect(jointX, y, 2, plankH);
      }
    } else if (floorStyle === "marble") {
      ctx.fillStyle = "#f4f6f8";
      ctx.fillRect(0, 0, 512, 512);

      const grad = ctx.createRadialGradient(180, 160, 20, 220, 220, 320);
      grad.addColorStop(0, "rgba(203, 213, 225, 0.35)");
      grad.addColorStop(1, "rgba(248, 250, 252, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 512);

      ctx.strokeStyle = "rgba(148, 163, 184, 0.38)";
      ctx.lineWidth = 3;
      const veins = [
        [0, 110, 140, 180, 310, 130, 512, 240],
        [40, 480, 180, 340, 340, 390, 500, 260],
        [0, 320, 120, 280, 250, 410, 410, 512],
      ];
      veins.forEach(([x0, y0, x1, y1, x2, y2, x3, y3]) => {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.bezierCurveTo(x1, y1, x2, y2, x3, y3);
        ctx.stroke();
      });

      ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, 254, 254);
      ctx.strokeRect(257, 1, 254, 254);
      ctx.strokeRect(1, 257, 254, 254);
      ctx.strokeRect(257, 257, 254, 254);
    } else {
      ctx.fillStyle = "#eef2f7";
      ctx.fillRect(0, 0, 512, 512);

      ctx.fillStyle = "#e7edf5";
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillRect(256, 256, 256, 256);

      ctx.strokeStyle = "#d5dee9";
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, 253, 253);
      ctx.strokeRect(257.5, 1.5, 253, 253);
      ctx.strokeRect(1.5, 257.5, 253, 253);
      ctx.strokeRect(257.5, 257.5, 253, 253);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(Math.max(2, repeatX), Math.max(2, repeatY));
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
