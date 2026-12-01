"use client";

import { useEffect, useState } from "react";

interface UserAvatarProps {
  name: string;
  avatarUrl?: string | null;
  avatarColor?: string | null;
  sizeClass?: string;
  textClass?: string;
  statusDotClass?: string;
}

export function UserAvatar({
  name,
  avatarUrl,
  avatarColor = "#6366f1",
  sizeClass = "h-9 w-9",
  textClass = "text-xs",
  statusDotClass,
}: UserAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const trimmedUrl = avatarUrl?.trim() || null;
  const initial = name.trim().slice(0, 1) || "?";

  return (
    <div className={`relative shrink-0 ${sizeClass}`}>
      {trimmedUrl && !imgFailed ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={trimmedUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${sizeClass} rounded-full border border-white/15 object-cover`}
        />
      ) : (
        <div
          className={`flex ${sizeClass} items-center justify-center rounded-full border border-white/15 font-bold text-white ${textClass}`}
          style={{ backgroundColor: avatarColor || "#6366f1" }}
        >
          {initial}
        </div>
      )}

      {statusDotClass && (
        <span
          className={`absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-slate-900 ${statusDotClass}`}
        />
      )}
    </div>
  );
}
