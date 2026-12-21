"use client";

import { useEffect, useState } from "react";
import { Globe, Pencil, Plus, Trash2, X } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import GroupCluster from "@/components/dashboard/GroupCluster";
import type { Chat } from "@/lib/chats";
import { GROUP_MAX } from "@/lib/agent-group-core";

export type MemberStatus = "working" | "thinking" | "waiting" | "queued" | "failed" | "done" | "idle";

/** Group members sheet: rename, shared goal, add/remove member, delete group.
    Deleting a group never deletes the agents — they go back to working alone. */
export default function GroupSheet({
  group,
  members,
  allAgents,
  status,
  onClose,
  onRename,
  onGoal,
  onAdd,
  onRemove,
  onDeleteGroup,
  onOpenAgent,
  onOpenBrowser,
}: {
  group: Chat;
  members: Chat[];
  allAgents: Chat[];
  status: Record<string, MemberStatus>;
  onClose: () => void;
  onRename: (name: string) => void;
  onGoal: (goal: string) => void;
  onAdd: (agentId: string) => void;
  onRemove: (agentId: string) => void;
  onDeleteGroup: () => void;
  onOpenAgent: (agentId: string) => void;
  onOpenBrowser: (agentId: string) => void;
}) {
  const [name, setName] = useState(group.agentName);
  const [goal, setGoal] = useState(group.groupGoal ?? "");
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => { setName(group.agentName); }, [group.agentName]);
  useEffect(() => { setGoal(group.groupGoal ?? ""); }, [group.groupGoal]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const candidates = allAgents.filter((a) => !members.some((m) => m.id === a.id));
  const statusLabel = (s?: MemberStatus) =>
    s === "working" ? "Working…" : s === "thinking" ? "Thinking…" : s === "waiting" ? "Needs you" : s === "queued" ? "In line for a browser…" : s === "failed" ? "Could not finish" : s === "done" ? "Done" : "Ready";

  return (
    <div className="grp-sheet-backdrop" onClick={onClose} role="presentation">
      <div className="grp-sheet" role="dialog" aria-label={`${group.agentName} group`} onClick={(e) => e.stopPropagation()}>
        <div className="grp-sheet-head">
          <GroupCluster members={members.map((m) => ({ id: m.id, color: m.agentColor }))} size={52} />
          <div className="min-w-0 flex-1">
            <div className="grp-sheet-title">{group.agentName}</div>
            <div className="grp-sheet-sub">{members.map((m) => m.agentName).join(", ")}</div>
          </div>
          <button type="button" className="vw-orb press" onClick={onClose} aria-label="Close group"><X size={20} /></button>
        </div>

        <label className="grp-field">
          <span>Group name</span>
          <span className="grp-input-row">
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} aria-label="Group name" />
            <button type="button" className="grp-btn" disabled={!name.trim() || name.trim() === group.agentName} onClick={() => onRename(name.trim())}>
              <Pencil size={14} /> Save
            </button>
          </span>
        </label>

        <label className="grp-field">
          <span>Shared goal (every member works from this)</span>
          <span className="grp-input-row">
            <input value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={300} placeholder="e.g. Launch the new product this week" aria-label="Shared goal" />
            <button type="button" className="grp-btn" disabled={goal.trim() === (group.groupGoal ?? "")} onClick={() => onGoal(goal.trim())}>Save</button>
          </span>
        </label>

        <div className="grp-members-head">
          <span>Members · {members.length}/{GROUP_MAX}</span>
          {members.length < GROUP_MAX && candidates.length > 0 && (
            <button type="button" className="grp-btn" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
              <Plus size={14} /> Add member
            </button>
          )}
        </div>

        {adding && (
          <div className="grp-add-list">
            {candidates.map((a) => (
              <button key={a.id} type="button" className="grp-member-row press" onClick={() => { onAdd(a.id); setAdding(false); }}>
                <BotAvatar color={a.agentColor} size={34} />
                <span className="min-w-0 flex-1 text-left"><b>{a.agentName}</b><small>Add to group</small></span>
                <Plus size={16} />
              </button>
            ))}
          </div>
        )}

        <div className="grp-members">
          {members.map((m) => (
            <div key={m.id} className="grp-member-row">
              <BotAvatar color={m.agentColor} size={38} working={status[m.id] === "working" || status[m.id] === "thinking"} />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpenAgent(m.id)} title={`Open ${m.agentName}'s own chat`}>
                <b>{m.agentName}</b>
                <small>{statusLabel(status[m.id])} · own memory, tools &amp; browser</small>
              </button>
              <button type="button" className="grp-icon-btn press" onClick={() => onOpenBrowser(m.id)} aria-label={`Open ${m.agentName}'s browser`} title={`${m.agentName}'s own browser`}>
                <Globe size={17} />
              </button>
              {members.length > 2 && (
                <button type="button" className="grp-icon-btn press" onClick={() => onRemove(m.id)} aria-label={`Remove ${m.agentName} from group`} title="Remove from group (agent stays)">
                  <X size={17} />
                </button>
              )}
            </div>
          ))}
        </div>

        <p className="grp-note">
          Every agent also works on its own — in a group they work together, each with its own
          memory, its own connected tools and <b>its own separate browser</b>. To give a task to
          one agent, write <b>@name</b>; to give it to everyone, write <b>@everyone</b>.
        </p>

        {confirmDelete ? (
          <div className="grp-delete-row">
            <span>Delete this group? The agents will not be deleted.</span>
            <button type="button" className="grp-btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
            <button type="button" className="grp-btn grp-btn-danger" onClick={onDeleteGroup}>Delete group</button>
          </div>
        ) : (
          <button type="button" className="grp-btn grp-btn-danger-ghost" onClick={() => setConfirmDelete(true)}>
            <Trash2 size={14} /> Delete group
          </button>
        )}
      </div>
    </div>
  );
}
