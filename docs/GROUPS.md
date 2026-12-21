# Agent Groups (21 Dec 2026)

The old **team system is removed**: no Team button/panel, no auto-assembled
specialists, no Main-chat team context, no agent-cooperation switch. Every agent
works **alone** by default — own chat, memory, connected tools, browser.

## Making a group
- **Drag** a buddy onto another buddy in the agents list (phone: hold ~0.4s then
  drag; PC/tablet: click-drag). Target highlights, drop merges into a group with
  a cluster icon (2 side by side, 3 one-top-two-bottom, 4 corners, 5–6 compact).
- Drag another agent onto the group to add (max 6). Esc / drag away cancels.
- Or **New Group** button (people icon above the list) → pick 2–6 agents.

## Group chat
- Cluster icon + name (auto from members, renameable) + one-line live status.
- Header/members sheet: rename, shared goal, add/remove member, delete group
  (agents are never deleted — they work alone again).
- Messages show which agent speaks (buddy + name + kaam mila/hand-off/result/final).
- `@MemberName` assigns one agent, `@everyone` gives everyone their part,
  plain message = the lead plans and assigns owners by role.
- Approvals (send/post/pay/delete) gate per member; the card names the member.
- Reply-guard: a group run always ends with a visible message, never silence.
- "ruko/stop" stops every member mid-run; a new message redirects the group.

## Group brain
Lead plans 1–7 steps (validated against real members; fallback split if the
planner fails), one owner per step, independent steps run **in parallel**,
dependent steps hand off visibly in chat, lead synthesises one final answer
with evidence. Caps: 7 steps, 3 per member, 10 tool rounds per step.

## Own browser per agent
Browser work runs on the **member agent's own chat computer** (its own E2B
sandbox, tabs and logins) — two members can browse different sites at the same
time without stealing each other's screen. The browser panel gets a tab per
member showing whose browser is whose and who is working/needs you/asleep.
At most 3 member browsers run at once (credit safety); extra browser steps
queue honestly. Idle browsers sleep under the existing 5-minute rule and wake
fast. Single-agent behaviour is unchanged.

Honest limit: group runs execute in the open app tab (like the old in-browser
loop), so keep the tab open during a group run; single-agent server runs are
unchanged. Old team data (`users/{uid}/teams/*`) is left untouched and ignored.
