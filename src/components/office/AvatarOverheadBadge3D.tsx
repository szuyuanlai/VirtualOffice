"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";

const FONT_FAMILY =
  '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", system-ui, sans-serif';
const BOTTOM_CENTER_ANCHOR = new THREE.Vector2(0.5, 0);

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawMicrophoneIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  isMicOpen: boolean
) {
  ctx.save();
  ctx.strokeStyle = "#ffffff";
  ctx.fillStyle = "#ffffff";
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Capsule mic body
  drawRoundedRectPath(ctx, cx - 8, cy - 19, 16, 24, 8);
  ctx.fill();

  // U-shaped pickup cradle
  ctx.beginPath();
  ctx.arc(cx, cy - 2, 15, 0.12 * Math.PI, 0.88 * Math.PI);
  ctx.stroke();

  // Stand stem & base
  ctx.beginPath();
  ctx.moveTo(cx, cy + 13);
  ctx.lineTo(cx, cy + 21);
  ctx.moveTo(cx - 9, cy + 21);
  ctx.lineTo(cx + 9, cy + 21);
  ctx.stroke();

  // Diagonal mute slash when muted
  if (!isMicOpen) {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(cx - 19, cy - 19);
    ctx.lineTo(cx + 19, cy + 19);
    ctx.stroke();
  }

  ctx.restore();
}

function buildOverheadBadgeTexture(params: {
  labelText: string;
  statusHex: string;
  showMicStatus: boolean;
  isMicOpen: boolean;
  isHovered: boolean;
}): { texture: THREE.CanvasTexture; width: number; height: number } {
  const { labelText, statusHex, showMicStatus, isMicOpen, isHovered } = params;

  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");
  const fontSpec = `700 40px ${FONT_FAMILY}`;
  let measuredTextWidth = 160;
  if (mCtx) {
    mCtx.font = fontSpec;
    measuredTextWidth = mCtx.measureText(labelText).width;
  }

  const padX = 28;
  const dotRadius = 13;
  const dotGap = 18;
  const pillH = 78;
  const pillW = Math.min(
    760,
    Math.max(176, Math.ceil(padX * 2 + dotRadius * 2 + dotGap + measuredTextWidth))
  );

  const outerPadX = 14;
  const outerPadBottom = 6;
  const outerPadTop = 10;
  const micSectionH = showMicStatus ? 92 : 0;

  const canvasW = pillW + outerPadX * 2;
  const canvasH = outerPadTop + micSectionH + pillH + outerPadBottom;

  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.clearRect(0, 0, canvasW, canvasH);

    // Optional Meeting Room translucent circular microphone badge stacked above pill
    if (showMicStatus) {
      const micCx = canvasW / 2;
      const micCy = outerPadTop + 38;
      const micR = 36;

      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.32)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.beginPath();
      ctx.arc(micCx, micCy, micR, 0, Math.PI * 2);
      ctx.fillStyle = isMicOpen
        ? "rgba(16, 185, 129, 0.72)"
        : "rgba(239, 68, 68, 0.72)";
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = isMicOpen
        ? "rgba(167, 243, 208, 0.9)"
        : "rgba(254, 202, 202, 0.9)";
      ctx.stroke();
      ctx.restore();

      drawMicrophoneIcon(ctx, micCx, micCy, isMicOpen);
    }

    // Main Semi-Transparent Status Dot + Name Box
    const pillX = outerPadX;
    const pillY = outerPadTop + micSectionH;

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 24);
    ctx.fillStyle = isHovered
      ? "rgba(15, 23, 42, 0.86)"
      : "rgba(15, 23, 42, 0.66)";
    ctx.fill();
    ctx.restore();

    // Crisp translucent glass border
    ctx.save();
    drawRoundedRectPath(ctx, pillX + 1.5, pillY + 1.5, pillW - 3, pillH - 3, 23);
    ctx.strokeStyle = isHovered
      ? "rgba(255, 255, 255, 0.62)"
      : "rgba(255, 255, 255, 0.36)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();

    // Status Color Dot (with crisp white halo ring)
    const dotCx = pillX + padX + dotRadius;
    const dotCy = pillY + pillH / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(dotCx, dotCy, dotRadius, 0, Math.PI * 2);
    ctx.fillStyle = statusHex;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
    ctx.stroke();
    ctx.restore();

    // Display Name Text
    ctx.save();
    ctx.font = fontSpec;
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    const maxTextW = pillW - padX * 2 - dotRadius * 2 - dotGap;
    ctx.fillText(labelText, dotCx + dotRadius + dotGap, dotCy + 1, maxTextW);
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return { texture, width: canvasW, height: canvasH };
}

function buildHoverDetailCardTexture(params: {
  department: string;
  nameWithTitle: string;
  statusText: string;
  statusHex: string;
}): { texture: THREE.CanvasTexture; width: number; height: number } {
  const { department, nameWithTitle, statusText, statusHex } = params;

  // Large high-DPI card with big legible typography (renders ~265x110px on screen)
  const canvasW = 760;
  const canvasH = 310;
  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.clearRect(0, 0, canvasW, canvasH);

    const pad = 16;
    const cardW = canvasW - pad * 2;
    const cardH = canvasH - pad * 2;

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    drawRoundedRectPath(ctx, pad, pad, cardW, cardH, 34);
    ctx.fillStyle = "rgba(2, 6, 23, 0.94)";
    ctx.fill();
    ctx.restore();

    ctx.save();
    drawRoundedRectPath(ctx, pad + 2, pad + 2, cardW - 4, cardH - 4, 32);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.restore();

    const leftX = pad + 38;
    const rightX = pad + cardW - 38;

    // Row 1: Department
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.font = `600 40px ${FONT_FAMILY}`;
    ctx.fillStyle = "#a5b4fc";
    ctx.fillText("部門", leftX, pad + 62);

    ctx.textAlign = "right";
    ctx.font = `700 42px ${FONT_FAMILY}`;
    ctx.fillStyle = "#f1f5f9";
    ctx.fillText(department, rightX, pad + 62, cardW - 190);

    // Row 2: Name + Job Title
    ctx.textAlign = "left";
    ctx.font = `500 40px ${FONT_FAMILY}`;
    ctx.fillStyle = "#94a3b8";
    ctx.fillText("名稱", leftX, pad + 136);

    ctx.textAlign = "right";
    ctx.font = `700 46px ${FONT_FAMILY}`;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(nameWithTitle, rightX, pad + 136, cardW - 190);

    // Divider line
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(leftX, pad + 178);
    ctx.lineTo(rightX, pad + 178);
    ctx.stroke();

    // Row 3: Live Status Dot + Full Status Text
    ctx.textAlign = "left";
    ctx.font = `500 40px ${FONT_FAMILY}`;
    ctx.fillStyle = "#94a3b8";
    ctx.fillText("狀態", leftX, pad + 224);

    ctx.font = `700 42px ${FONT_FAMILY}`;
    const maxStatusW = cardW - 235;
    const measuredStatusW = Math.min(
      maxStatusW,
      ctx.measureText(statusText).width
    );
    ctx.textAlign = "right";
    ctx.fillStyle = "#f8fafc";
    ctx.fillText(statusText, rightX, pad + 224, maxStatusW);

    ctx.beginPath();
    ctx.arc(rightX - measuredStatusW - 30, pad + 224, 13, 0, Math.PI * 2);
    ctx.fillStyle = statusHex;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return { texture, width: canvasW, height: canvasH };
}

interface AvatarOverheadBadge3DProps {
  y: number;
  displayName: string;
  isSelf: boolean;
  department: string;
  jobTitle?: string;
  statusText: string;
  statusHex: string;
  showMicStatus: boolean;
  isMicOpen: boolean;
  isHovered: boolean;
  hideHoverCard?: boolean;
  onPointerOver: () => void;
  onPointerOut: () => void;
  onClick?: () => void;
}

/**
 * Pure WebGL Billboard Sprite rendering the always-visible semi-transparent
 * "Status Dot + Display Name" box (plus optional Meeting Room Mic badge & hover detail card).
 *
 * Eliminates all React 19 + drei `<Html>` createRoot/unmount races, Chromium GPU backdrop-filter
 * dropouts, and modal z-index bleeding — guaranteed 100% visible on every frame for every avatar.
 */
export function AvatarOverheadBadge3D({
  y,
  displayName,
  isSelf,
  department,
  jobTitle,
  statusText,
  statusHex,
  showMicStatus,
  isMicOpen,
  isHovered,
  hideHoverCard = false,
  onPointerOver,
  onPointerOut,
  onClick,
}: AvatarOverheadBadge3DProps) {
  const badgeSpriteRef = useRef<THREE.Sprite | null>(null);
  const hoverSpriteRef = useRef<THREE.Sprite | null>(null);
  const tmpWorldPosRef = useRef(new THREE.Vector3());

  const labelText = `${displayName}${isSelf ? " (我)" : ""}`;
  const nameWithTitle = jobTitle?.trim()
    ? `${displayName} · ${jobTitle.trim()}`
    : displayName;

  const badgeAsset = useMemo(
    () =>
      buildOverheadBadgeTexture({
        labelText,
        statusHex,
        showMicStatus,
        isMicOpen,
        isHovered,
      }),
    [isHovered, isMicOpen, labelText, showMicStatus, statusHex]
  );

  useEffect(() => {
    return () => {
      badgeAsset.texture.dispose();
    };
  }, [badgeAsset]);

  const showHoverCard = isHovered && !hideHoverCard;
  const hoverAsset = useMemo(() => {
    if (!showHoverCard) return null;
    return buildHoverDetailCardTexture({
      department,
      nameWithTitle,
      statusText,
      statusHex,
    });
  }, [department, nameWithTitle, showHoverCard, statusHex, statusText]);

  useEffect(() => {
    return () => {
      hoverAsset?.texture.dispose();
    };
  }, [hoverAsset]);

  // Base world height keeps the pill crisp and compact right above the head
  const baseBadgeWorldH = showMicStatus ? 0.66 * (badgeAsset.height / 94) : 0.66;
  const badgeAspect = badgeAsset.width / Math.max(1, badgeAsset.height);

  useFrame((state) => {
    const sprite = badgeSpriteRef.current;
    if (!sprite) return;

    const worldPos = sprite.getWorldPosition(tmpWorldPosRef.current);
    const dist = state.camera.position.distanceTo(worldPos);
    const distScale = THREE.MathUtils.clamp(dist / 24, 0.55, 1.65);

    const worldH = baseBadgeWorldH * distScale;
    const worldW = worldH * badgeAspect;
    sprite.scale.set(worldW, worldH, 1);

    const hoverSprite = hoverSpriteRef.current;
    if (hoverSprite && hoverAsset) {
      const hoverH = 2.35 * distScale;
      const hoverW = hoverH * (hoverAsset.width / hoverAsset.height);
      hoverSprite.position.set(0, y + worldH + 0.06 * distScale, 0);
      hoverSprite.scale.set(hoverW, hoverH, 1);
    }
  });

  const handleOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    onPointerOver();
  };

  const handleOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    onPointerOut();
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (onClick) {
      e.stopPropagation();
      onClick();
    }
  };

  return (
    <>
      <sprite
        ref={badgeSpriteRef}
        position={[0, y, 0]}
        center={BOTTOM_CENTER_ANCHOR}
        frustumCulled={false}
        renderOrder={999}
        onPointerOver={handleOver}
        onPointerOut={handleOut}
        onClick={handleClick}
      >
        <spriteMaterial
          map={badgeAsset.texture}
          transparent
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      </sprite>

      {showHoverCard && hoverAsset && (
        <sprite
          ref={hoverSpriteRef}
          position={[0, y + baseBadgeWorldH + 0.1, 0]}
          center={BOTTOM_CENTER_ANCHOR}
          frustumCulled={false}
          renderOrder={1000}
          raycast={() => null}
        >
          <spriteMaterial
            map={hoverAsset.texture}
            transparent
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
          />
        </sprite>
      )}
    </>
  );
}
