import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

// Prince, 21 Dec 2026: team system removed. Main is a personal agent that works
// ALONE until the owner makes a group by dragging buddies together.
test('main chat: no team context, no cooperation — agent alone until grouped', () => {
  const lib = read('lib/main-chat.ts');
  assert.doesNotMatch(lib, /YOUR COWORKER BOTS/);
  assert.doesNotMatch(lib, /collab\.ask/);
  assert.match(lib, /works ALONE/);
  const page = read('app/dashboard/page.tsx');
  assert.doesNotMatch(page, /mainChatContext/);
  assert.doesNotMatch(page, /coopPrompt|collabBlock/);
});

test('main chat: sidebar tab opens a real chat', () => {
  const page = read('app/dashboard/page.tsx');
  assert.match(page, /handleMainChat/);
  assert.match(page, /main: true/);
  const sidebar = read('components/dashboard/Sidebar.tsx');
  assert.match(sidebar, /onMainChat\(\)/);
  assert.doesNotMatch(sidebar, /requestFullscreen/);
});

test('full-screen chat: two-lines button hides the sidebar on PC/tablet', () => {
  const header = read('components/dashboard/ChatHeader.tsx');
  assert.match(header, /toggleSidebar\(\)/);
  const sidebar = read('components/dashboard/Sidebar.tsx');
  assert.match(sidebar, /sidebarHidden \? "md:hidden"/);
});
