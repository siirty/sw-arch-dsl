// Count invocations from the controller, never model claims or injected context.
// For custom searches keep separate counts until relevance can be reviewed.
export function usage(rows) {
  const assisted = rows.filter((r) => r.arm === "assisted");
  const eligible = assisted.filter((r) => !r.task.startsWith("feature-"));
  const events = assisted.flatMap((r) => r.tools ?? []);
  const used = (r) => r.tools?.some((t) => t.ok);
  const relevant = (r) =>
    r.tools?.some(
      (t) =>
        t.ok &&
        (t.taskDefault ||
          (r.task.startsWith("review-") &&
            ["impact", "dependencies", "constraints"].includes(t.command))),
    );
  const successful = events.filter((t) => t.ok);
  const ordered = events.map((t) => t.ms).sort((a, b) => a - b);
  const categories = Object.fromEntries(
    [...new Set(assisted.map((r) => r.task.split("-")[0]))].map((k) => {
      const trials = assisted.filter((r) => r.task.startsWith(k + "-"));
      return [
        k,
        {
          attempts: trials.length,
          used: trials.filter(used).length,
          correctWhenUsed: trials.filter((r) => used(r) && r.correct).length,
        },
      ];
    }),
  );
  return {
    assisted: assisted.length,
    invoked: assisted.filter((r) => r.tools?.length).length,
    used: assisted.filter(used).length,
    eligible: eligible.length,
    relevant: eligible.filter(relevant).length,
    adoption: eligible.length
      ? eligible.filter(relevant).length / eligible.length
      : null,
    calls: events.length,
    successful: successful.length,
    failed: events.length - successful.length,
    p50Ms: ordered[Math.ceil(ordered.length * 0.5) - 1] ?? null,
    p95Ms: ordered[Math.ceil(ordered.length * 0.95) - 1] ?? null,
    byCommand: Object.fromEntries(
      [...new Set(events.map((t) => t.command))].map((k) => [
        k,
        events.filter((t) => t.command === k).length,
      ]),
    ),
    categories,
  };
}
