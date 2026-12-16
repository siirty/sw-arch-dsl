# ForgeOS impact, review and test evidence

Run from the built tool checkout with the dependencies in the [Rust discovery guide](rust-discovery.md). Use a clean trusted disposable ForgeOS checkout and an external output directory for test execution. Fetch the locked workspace dependencies first. The ForgeOS test environment requires Linux, Bubblewrap, GCC and support for user namespaces.

```sh
node scripts/swarch.mjs impact --project ../forge-os --format markdown
node scripts/swarch.mjs review --project ../forge-os --base HEAD^ --head HEAD
node scripts/swarch.mjs verify --project ../forge-os --trusted-project --run-tests ../records.json
node scripts/swarch.mjs verify --project ../forge-os --records ../records.json
```

The [scenario definitions](../examples/forgeos/scenarios.mjs) bind alternative execution paths to Rust functions. A sequence represents expected interactions. It does not imply a static call, synchronous completion or observation of each branch. The report retains the data, state and interaction kind at each step. Missing source or test symbols make the flow indeterminate.

The full approved catalog comes from specifications/requirements. Each row keeps its revision, canonical hash and verification text. Requirements without a reviewed association remain unmapped. A specified requirement has component associations but no mapped test. Missing means a test link exists without results. Dirty trees, other revisions and changed requirement hashes make evidence stale. Failed and passed refer to the named test only. One test can supply partial evidence for multiple clauses. A completed test does not certify every path or constitute production acceptance.

The command builds the workspace and runs each distinct mapped integration test with Cargo's exact filter. Each log is stored beside the record file under its SHA-256 name. Keep the records and logs together. Preserve these files as CI artifacts under the tested commit. Use trusted CI provenance. A checksum cannot authenticate its author.

The default report is JSON. Use markdown for PR summaries. Exit code 1 indicates an enforced dependency violation or a current linked test failure. Code 2 means invalid input or incomplete analysis. Missing or stale results are advisory. A package witness starts at a changed file and traverses consumers of normal local declarations. This deliberately includes optional and platform-conditional edges. Treat impact as a review candidate. Check changes to unmapped files separately.

## Local evidence on efcae7d

The full converter_slice integration suite passed all seven tests. Separately, verify captured three distinct passing test logs for the four declared workflows. All modeled step and test IDs resolved. Of 101 approved clauses, seven had passing linked tests, nine had component mappings without test links, and 85 remained unmapped. These counts describe the external profile and the tested checkout only. Trial artifacts stay outside version control.
