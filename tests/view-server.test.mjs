import assert from "node:assert/strict";
import { test } from "node:test";
import { serveViewer } from "../scripts/view.mjs";

test("view command serves parsed IR and browser assets on loopback", async () => {
  const server = await serveViewer(["--project", ".", "--model", "examples/viewer-demo.sg"]);
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const [model, page, app, projection, missing] = await Promise.all([
      fetch(`${url}/model.json`), fetch(url), fetch(`${url}/app.mjs`), fetch(`${url}/projection.js`), fetch(`${url}/unknown`),
    ]);
    assert.equal(server.address().address, "127.0.0.1");
    assert.equal(model.status, 200);
    assert.equal((await model.json()).schemaVersion, "0");
    assert.match(await page.text(), /Architecture viewer/);
    assert.match(await app.text(), /projectGraph/);
    assert.match(await projection.text(), /function projectGraph/);
    assert.equal(missing.status, 404);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
