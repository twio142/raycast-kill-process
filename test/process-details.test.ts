import * as assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatElapsed,
  parseMacProcessDetails,
  parseWindowsProcessDetails,
  toInlineCode,
} from "../src/utils/process-details";

test("parses macOS ps output with a padded day and arguments", () => {
  const details = parseMacProcessDetails(
    "someuser  Tue Dec  8 09:41:02 2026     /usr/bin/node /tmp/server.js --port 3000\n",
  );
  assert.equal(details?.user, "someuser");
  assert.equal(details?.command, "/usr/bin/node /tmp/server.js --port 3000");
  assert.deepEqual(details?.startedAt, new Date(2026, 11, 8, 9, 41, 2));
});

test("keeps spaces inside the macOS command", () => {
  const details = parseMacProcessDetails(
    "root Mon Nov 30 23:05:59 2026 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --type=renderer",
  );
  assert.equal(details?.command, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --type=renderer");
  assert.deepEqual(details?.startedAt, new Date(2026, 10, 30, 23, 5, 59));
});

test("returns undefined for empty or unexpected macOS output", () => {
  assert.equal(parseMacProcessDetails(""), undefined);
  assert.equal(parseMacProcessDetails("\n"), undefined);
  assert.equal(parseMacProcessDetails("garbage"), undefined);
});

test("parses the Windows JSON", () => {
  const details = parseWindowsProcessDetails(
    '{"c":"\\"C:\\\\Program Files\\\\App\\\\app.exe\\" --flag","u":"PC\\\\someone","s":"2026-12-08T08:00:00.0000000Z"}',
  );
  assert.equal(details?.command, '"C:\\Program Files\\App\\app.exe" --flag');
  assert.equal(details?.user, "PC\\someone");
  assert.equal(details?.startedAt?.toISOString(), "2026-12-08T08:00:00.000Z");
});

test("leaves unreadable Windows fields unset", () => {
  assert.equal(parseWindowsProcessDetails("null"), undefined);
  const details = parseWindowsProcessDetails('{"c":null,"u":null,"s":"not a date"}');
  assert.deepEqual(details, { command: undefined, user: undefined, startedAt: undefined });
});

test("formats elapsed time with its two largest units", () => {
  assert.equal(formatElapsed(-1), "0s");
  assert.equal(formatElapsed(42_000), "42s");
  assert.equal(formatElapsed(7 * 60_000 + 3_000), "7m 3s");
  assert.equal(formatElapsed(5 * 3_600_000 + 12 * 60_000), "5h 12m");
  assert.equal(formatElapsed(3 * 86_400_000 + 4 * 3_600_000), "3d 4h");
});

test("renders a command as inline code, verbatim", () => {
  assert.equal(toInlineCode("/usr/bin/node a_b.js *.txt --port 3000"), "`/usr/bin/node a_b.js *.txt --port 3000`");
  assert.equal(toInlineCode("C:\\Windows\\app.exe"), "`C:\\Windows\\app.exe`");
  assert.equal(toInlineCode("echo `x` ``y``"), "``` echo `x` ``y`` ```");
  assert.equal(toInlineCode("`x`"), "`` `x` ``");
  assert.equal(toInlineCode("one\ntwo"), "`one two`");
});
