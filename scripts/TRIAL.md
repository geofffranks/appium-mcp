# Isolated Appium MCP 2.1.4 trial

Do not point the installed upstream at this build. Recreate the Appium and Lappie effort worktrees from the commit pins in the delivery report and use the matching Lappie acceptance runbook (`mobile/acceptance/README.md` and `.polytoken/skills/appium-simulator-validation/SKILL.md`). Use the same runtime for dependency installation, checks, build and launch.

From the recreated Appium worktree on this Apple Silicon host:

```sh
APPIUM_TRIAL=$PWD
runtime="$APPIUM_TRIAL/.trial-runtime"
mkdir -p "$runtime"
(
  set -e
  cd "$runtime"
  archive=node-v24.23.0-darwin-arm64.tar.xz
  curl -fsSLO "https://nodejs.org/dist/v24.23.0/$archive"
  curl -fsSL https://nodejs.org/dist/v24.23.0/SHASUMS256.txt |
    grep "  $archive\$" | shasum -a 256 -c -
  tar -xf "$archive"
) && export PATH="$runtime/node-v24.23.0-darwin-arm64/bin:$PATH"
node -p '`${process.version} ${process.execPath}`'
npm_config_engine_strict=true rtk npm ci
rtk npm run lint && rtk npm test && rtk npm run build
node scripts/trial-stdio.mjs
```

The smoke test launches the absolute `packages/appium-mcp/dist/index.js` with `process.execPath` and uses a mock loopback WebDriver. It uses no simulator and does not contact the installed Appium MCP. Pass the absolute Lappie trial worktree path as the first argument to also check Lappie's normalization of the stdio list replies.

For a live scenario, independently confirm the exact iOS simulator UDID is authorized and not serving other work. The trial process cannot see the installed server's in-memory sessions. Follow the Lappie runbook for dev client and app readiness. For injected `callTool` use the same SDK stdio client as the smoke test, launching the built artifact under the same absolute Node path, with a separate `HOME` for WDA cache and without `APPIUM_MCP_PERSIST_REMOTE_SESSIONS_PATH`. Pass results through Lappie's `checkResult` from `mobile/acceptance/pilot/managedWorkflow.mjs` to normalize structured and text results. Use the injected client for the whole scenario. For a CLI scenario instead, use a separate loopback Ratatoskr instance with just this stdio command and only the `appium` upstream. Point `PILOT_MCP_URL` (and `PILOT_MCP_HOST` if required) at that endpoint. Verify its executable, Node path, and endpoint before touching the simulator; do not reconnect or edit the installed gateway. Record the transport used for each scenario.

- **Fresh:** Prepare the selected UDID. Create with the returned hint and the Lappie no-install/no-launch/no-reset overrides. Confirm the exact UDID in `action=list`, read page source with that session ID, then delete and verify the row disappears.
- **Recovery:** In the same MCP process, leave an owned session on that UDID by interrupting the caller without teardown. Start a fresh Lappie run and verify it removes the confirmed same-target row and creates a usable session. Do not touch rows for other targets or rows without confirmed identity.
- **App preservation:** Before and after creating the session without install, launch or reset, check the installed app and relevant pre-existing state. Initial tooling success alone does not verify preservation.
- **Borrowing:** With the owner session still running, pass its ID to the borrower and use the existing exact session-to-target check. The borrower must not run prepare or delete. In the same MCP process, read page source again using the original ID after the borrower exits; check that WDA did not restart. The owner performs teardown.

Stop if the simulator is serving a retained or borrowed session you cannot use, or if you cannot establish the selected target. Do not restart its WDA to force a trial pass.
