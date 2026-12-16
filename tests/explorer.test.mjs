import test from "node:test";
import assert from "node:assert/strict";
import { renderExplorer, sideBySide } from "../scripts/explorer.mjs";
test("snapshot escapes data and has no external script dependency", () => {
  const html = renderExplorer({ value: "</script><img src=x>" });
  assert.ok(!html.includes("</script><img"));
  assert.ok(!html.includes("<script src="));
  assert.match(html, /application\/json/);
});
test("side-by-side keeps context and aligned insertions", () => {
  const rows = sideBySide("@@ -4,2 +4,3 @@\n a\n-b\n+c\n+d\n");
  assert.deepEqual(rows, [
    [" a", " a"],
    ["-b", "+c"],
    [null, "+d"],
  ]);
});
