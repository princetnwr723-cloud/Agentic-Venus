"use client";

import BotAvatar from "@/components/BotAvatar";
import { clusterLayout } from "@/lib/agent-group-core";
import type { AvatarColor } from "@/lib/bots";

/** The group icon: member buddies clustered, every face visible.
    2 side by side · 3 one top two bottom · 4 four corners · 5-6 compact. */
export default function GroupCluster({
  members,
  size = 40,
  workingIds,
}: {
  members: Array<{ id: string; color: AvatarColor }>;
  size?: number;
  workingIds?: Set<string>;
}) {
  const shown = members.slice(0, 6);
  const layout = clusterLayout(shown.length || 1);
  return (
    <span className="grp-cluster" style={{ width: size, height: size }} aria-hidden>
      {shown.map((m, i) => {
        const p = layout[i] ?? layout[layout.length - 1];
        const px = Math.max(12, Math.round(size * p.s));
        return (
          <span
            key={m.id}
            className="grp-cluster-buddy"
            style={{
              width: px,
              height: px,
              left: `calc(${p.x * 100}% - ${px / 2}px)`,
              top: `calc(${p.y * 100}% - ${px / 2}px)`,
              zIndex: i + 1,
            }}
          >
            <BotAvatar color={m.color} size={px} working={workingIds?.has(m.id)} />
          </span>
        );
      })}
    </span>
  );
}
