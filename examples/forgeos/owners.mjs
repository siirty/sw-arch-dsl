import { readFileSync } from "node:fs";
export const ownership = JSON.parse(
  readFileSync(new URL("ownership.json", import.meta.url), "utf8"),
);

// The pilot model describes launch boundaries. Add other implementation
// owners only when Cargo actually reports their package and targets.
export function attachOwners(report, approved, links = ownership) {
  const components = new Map(report.components.map((c) => [c.id, c]));
  const packages = new Map(report.packages.map((p) => [p.manifest, p]));
  for (const id of new Set(Object.values(links).flatMap(([, ...ids]) => ids))) {
    if (components.has(id)) continue;
    const manifest = "crates/forgeos-" + id + "/Cargo.toml";
    const pkg = packages.get(manifest);
    if (!pkg?.targets.length || pkg.name !== "forgeos-" + id) continue;
    const component = {
      id,
      manifest,
      sources: pkg.targets.map((t) => t.path),
      boundary: "support",
    };
    report.components.push(component);
    components.set(id, component);
  }
  report.unmapped = report.unmapped.filter(
    (path) => !report.components.some((c) => c.manifest === path),
  );
  return [...approved.values()].map((row) => {
    const [hash, ...ids] = links[row.id] ?? [];
    const current =
      hash === row.sha256 &&
      ids.length > 0 &&
      ids.every((id) => {
        const pkg = packages.get(components.get(id)?.manifest);
        return (
          pkg?.targets.length &&
          pkg.name ===
            ({ converter: "unit-converter", tracker: "expense-tracker" }[id] ??
              "forgeos-" + id)
        );
      });
    return {
      ...row,
      components: current ? ids : [],
      ownership: current ? "reviewed" : hash ? "stale" : "unmapped",
    };
  });
}
