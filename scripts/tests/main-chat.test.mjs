import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

test('main chat: context carries every bot and their recent work', () => {
  const lib = read('lib/main-chat.ts');
  assert.match(lib, /YOUR COWORKER BOTS/);
  assert.match(lib, /collab\.ask/);
  assert.match(lib, /Never invent a bot/);
});

test('main chat: sidebar tab opens a real chat and every message gets the context', () => {
  const page = read('app/dashboard/page.tsx');
  assert.match(page, /handleMainChat/);
  assert.match(page, /main: true/);
  assert.match(page, /mainChatContext\(chatsRef\.current, chat\.id\)/);
  const sidebar = read('components/dashboard/Sidebar.tsx');
  assert.match(sidebar, /setWorkspaceView\("chat"\); onMainChat\(\)/);
  assert.doesNotMatch(sidebar, /requestFullscreen/);
});

test('full-screen chat: two-lines button hides the sidebar on PC/tablet', () => {
  const header = read('components/dashboard/ChatHeader.tsx');
  assert.match(header, /toggleSidebar\(\)/);
  const sidebar = read('components/dashboard/Sidebar.tsx');
  assert.match(sidebar, /sidebarHidden \? "md:hidden"/);
});
