// The terminal and the browser of a computer are two separate tools.
// The agent (and the person) can run any command in the terminal, but a terminal command must never be a back door
// into the browser: no driving Chrome, no remote-debugging port, no Playwright/Puppeteer/Selenium, no fake keyboard or mouse.
// Browser work goes through the Cloud browser tools only.

const RULES: RegExp[] = [
  /(^|[^a-z0-9])(google-chrome(-stable)?|chromium(-browser)?|chromedriver|chrome-headless-shell|msedge|firefox|geckodriver)([^a-z0-9]|$)/i,
  /remote-debugging|:9222(?![0-9])|\.chrome-agent|chrome-restart/i,
  /\b(playwright|puppeteer|selenium|webdriver|pyppeteer|nodriver|undetected[-_]chromedriver|browser[-_]use)\b/i,
  /\b(xdotool|wmctrl|xte|xinput|ydotool|xvkbd)\b/i,
  /\b(pkill|killall|kill)\b[^\n;|&]*\bchrome\b/i,
  /DISPLAY\s*=\s*:\d/i,
];

export const BROWSER_BLOCK_MESSAGE =
  "Blocked: the terminal is not connected to the browser. Commands that open, drive or control Chrome (Chrome itself, port 9222, Playwright, Puppeteer, Selenium, xdotool…) are not allowed here. " +
  "For anything in a browser use the Cloud browser tab (the agent uses its browser tools for that). " +
  "Plain downloads such as curl or wget, and normal programming, work as usual.";

/** A message when the command tries to control the browser, otherwise null. */
export function browserControlViolation(command: string): string | null {
  const c = String(command ?? "");
  for (const r of RULES) if (r.test(c)) return BROWSER_BLOCK_MESSAGE;
  return null;
}
