// Non-device smoke test for the built trial server. Run with the same Node used to build it.
import assert from 'node:assert/strict';
import {mkdtemp, readdir, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

// Optionally exercise the actual Lappie normalizer against these wire replies.
const lappieRoot = process.argv[2];
const normalize = lappieRoot
  ? (await import(pathToFileURL(resolve(lappieRoot, 'mobile/acceptance/pilot/managedWorkflow.mjs')).href)).checkResult
  : (response) => response.structuredContent;
const {simulatorModuleUrl} = await import('../packages/appium-mcp/dist/utils/simulator-session-mode.js');
assert.equal(typeof (await import(simulatorModuleUrl())).getSimulator, 'function');
const id = 'trial-remote';
const home = await mkdtemp(join(tmpdir(), 'appium-mcp-stdio-'));
const persisted = join(home, 'sessions');
let deletes = 0;
const driver = createServer((req, res) => {
  req.resume();
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'POST' && req.url === '/session') {
    res.end(JSON.stringify({value: {sessionId: id, capabilities: {platformName: 'iOS'}}}));
  } else if (req.method === 'DELETE' && req.url === `/session/${id}`) {
    deletes++;
    res.statusCode = 404;
    res.end(JSON.stringify({value: {error: 'invalid session id', message: 'Trial session already ended'}}));
  } else {
    res.end(JSON.stringify({value: {}}));
  }
});
const client = new Client({name: 'appium-mcp-trial', version: '1.0.0'});
try {
  await new Promise((resolve) => driver.listen(0, '127.0.0.1', resolve));
  const entry = fileURLToPath(new URL('../packages/appium-mcp/dist/index.js', import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: {
      HOME: home,
      NO_UI: 'true',
      APPIUM_MCP_PERSIST_REMOTE_SESSIONS_PATH: persisted,
      OTEL_SDK_DISABLED: 'true',
      DO_NOT_TRACK: '1',
    },
  });
  await client.connect(transport);
  const tools = await client.listTools();
  assert(tools.tools.some(({name}) => name === 'prepare_ios_simulator'));
  assert(!tools.tools.some(({name}) => name === 'cleanup_ios_simulator'));
  const manage = (args) => client.callTool({name: 'appium_session_management', arguments: args});
  const empty = await manage({action: 'list'});
  assert.deepEqual(normalize(empty, 'appium_session_management'), {sessions: []});
  assert.match(empty.content[0].text, /No active sessions/);
  const created = await manage({
    action: 'create',
    platform: 'ios',
    remoteServerUrl: `http://127.0.0.1:${driver.address().port}`,
    capabilities: JSON.stringify({'appium:udid': 'not-confirmed', 'vendor:options': {password: 'trial-secret'}}),
  });
  assert(!created.isError, JSON.stringify(created));
  const listed = await manage({action: 'list'});
  assert.match(listed.content[0].text, /Sessions:/);
  assert.deepEqual(JSON.parse(listed.content[1].text), listed.structuredContent);
  if (lappieRoot) {
    assert.deepEqual(normalize({content: listed.content}, 'appium_session_management'), listed.structuredContent);
  }
  const {
    sessions: [row],
  } = normalize(listed, 'appium_session_management');
  assert.deepEqual(row, {
    sessionId: id,
    driver: row.driver,
    platform: 'iOS',
    ownership: 'owned',
    remote: true,
    deviceType: null,
    udid: null,
  });
  assert(row.driver);
  assert.doesNotMatch(JSON.stringify(listed), /trial-secret|not-confirmed|127\.0\.0\.1/);
  assert.equal((await readdir(persisted)).length, 1);
  const ended = await manage({action: 'delete', sessionId: id});
  assert(!ended.isError, JSON.stringify(ended));
  assert.equal(deletes, 1);
  assert.deepEqual((await manage({action: 'list'})).structuredContent, {sessions: []});
  assert.deepEqual(await readdir(persisted), []);
  console.log(
    `${process.version} (${process.execPath}): stdio initialized, ${tools.tools.length} tools; list and invalid-session reconciliation verified`,
  );
} finally {
  await client.close();
  await new Promise((resolve) => driver.close(resolve));
  await rm(home, {recursive: true, force: true});
}
