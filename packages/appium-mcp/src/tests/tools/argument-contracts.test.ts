import {describe, expect, jest, test} from '@jest/globals';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {FastMCP} from 'fastmcp';

const mockAndroidDevices = jest.fn(async () => []);
const mockIOSDevices = jest.fn(async () => []);

jest.unstable_mockModule('../../devicemanager/adb-manager.js', () => ({
  ADBManager: {getInstance: () => ({initialize: async () => ({getConnectedDevices: mockAndroidDevices})})},
}));
jest.unstable_mockModule('../../devicemanager/ios-manager.js', () => ({
  IOSManager: {getInstance: () => ({getDevicesByType: mockIOSDevices, listSimulators: async () => []})},
}));
jest.unstable_mockModule('@appium/support', () => ({
  fs: {hasAccess: async () => true},
  plist: {parsePlistFile: async () => ({CFBundleIdentifier: 'com.example.wda'})},
}));
jest.unstable_mockModule('@appium/coresim', () => ({
  NativeSimctl: class {
    async bootDevice() {}
    async waitForBoot() {}
    async getEnv() {
      return 'arm64';
    }
    async installApp() {}
    async launchApp() {}
    async terminateApp() {}
    async isAppInstalled() {
      return true;
    }
    async listProcesses() {
      return [];
    }
  },
}));
jest.unstable_mockModule('../../tools/tool-response.js', () => ({
  errorResult: (text: string) => ({content: [{type: 'text', text}], isError: true}),
  textResult: (text: string) => ({content: [{type: 'text', text}]}),
  toolErrorMessage: (error: unknown) => String(error),
}));
jest.unstable_mockModule('../../logger.js', () => ({log: {info: jest.fn(), error: jest.fn()}}));
jest.unstable_mockModule('../../tools/session/create-session.js', () => ({
  createSessionAction: jest.fn(async () => ({content: [{type: 'text', text: 'mock create'}]})),
  DRIVER_MODE_PLATFORMS: ['ios', 'android', 'general'],
}));
jest.unstable_mockModule('../../tools/session/attach-session.js', () => ({attachSessionAction: jest.fn()}));
jest.unstable_mockModule('../../tools/session/delete-session.js', () => ({deleteSessionAction: jest.fn()}));
jest.unstable_mockModule('../../tools/session/detach-session.js', () => ({detachSessionAction: jest.fn()}));
jest.unstable_mockModule('../../tools/session/list-sessions.js', () => ({
  listSessionsAction: jest.fn(async () => ({content: [{type: 'text', text: 'No active sessions found.'}]})),
}));
jest.unstable_mockModule('../../tools/session/select-session.js', () => ({selectSessionAction: jest.fn()}));

const {default: registerSelectDevice} = await import('../../tools/session/select-device.js');
const {default: registerSession} = await import('../../tools/session/session.js');
const {default: registerPrepareSimulator} = await import('../../tools/ios/prepare-ios-simulator.js');

type ToolDefinition = Parameters<FastMCP['addTool']>[0];

function registerContractTools(): ToolDefinition[] {
  const tools: ToolDefinition[] = [];
  const server = {addTool: (tool: ToolDefinition) => tools.push(tool)};
  registerSelectDevice(server as unknown as FastMCP);
  registerSession(server as unknown as FastMCP);
  registerPrepareSimulator(server as unknown as FastMCP);
  return tools;
}

function getTool(tools: Map<string, ToolDefinition>, name: string): ToolDefinition {
  const tool = tools.get(name);
  if (!tool) {
    throw new Error(`Expected registered tool '${name}'`);
  }
  return tool;
}

function getParameters(tool: ToolDefinition): any {
  if (!tool.parameters) {
    throw new Error(`Tool '${tool.name}' has no registered parameters`);
  }
  return tool.parameters;
}

async function withMcpClient<T>(action: (client: Client) => Promise<T>): Promise<T> {
  const server = new FastMCP({
    name: 'argument-contract-test',
    version: '1.0.0',
    logger: {debug: jest.fn(), error: jest.fn(), info: jest.fn(), log: jest.fn(), warn: jest.fn()},
  });
  for (const tool of registerContractTools()) {
    server.addTool(tool);
  }
  const client = new Client({name: 'argument-contract-test-client', version: '1.0.0'});
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return await action(client);
  } finally {
    await client.close();
    await clientTransport.close();
    await serverTransport.close();
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

describe('registered tool argument contracts', () => {
  test('accepts canonical discovery, preparation, and create argument examples', async () => {
    const tools = registerContractTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    const canonical = [
      ['select_device', {platform: 'android'}],
      ['select_device', {platform: 'ios', iosDeviceType: 'simulator'}],
      ['select_device', {platform: 'ios', iosDeviceType: 'simulator', deviceUdid: 'chosen-device'}],
      ['prepare_ios_simulator', {udid: 'chosen-device'}],
      ['appium_session_management', {action: 'create', platform: 'android'}],
      ['appium_session_management', {action: 'create', platform: 'general'}],
    ] as const;

    for (const [name, args] of canonical) {
      const parameters = getParameters(getTool(byName, name));
      const parsed = await parameters['~standard'].validate(args);
      expect(parsed.issues).toBeUndefined();
    }
  });

  test('preserves registered schema names, enums, conditional and default fields', async () => {
    const tools = new Map(registerContractTools().map((tool) => [tool.name, tool]));
    const select = getParameters(getTool(tools, 'select_device'));
    const prepare = getParameters(getTool(tools, 'prepare_ios_simulator'));
    const session = getParameters(getTool(tools, 'appium_session_management'));

    expect(Object.keys(select.shape).sort()).toEqual(['deviceUdid', 'iosDeviceType', 'platform']);
    expect(await select['~standard'].validate({platform: 'android'})).toEqual(
      expect.objectContaining({value: {platform: 'android'}}),
    );
    expect((await select['~standard'].validate({platform: 'ios'})).issues?.[0].message).toMatch(/iosDeviceType/);
    expect(
      (await select['~standard'].validate({platform: 'IOS', iosDeviceType: 'simulator'})).issues?.[0].message,
    ).toMatch(/ios|android/);

    expect(Object.keys(prepare.shape).sort()).toEqual(['forceRefreshWda', 'platform', 'skipWda', 'udid']);
    expect(await prepare['~standard'].validate({udid: 'chosen-device'})).toEqual(
      expect.objectContaining({value: expect.objectContaining({platform: 'ios', udid: 'chosen-device'})}),
    );
    const wrongPrepareField = await prepare['~standard'].validate({deviceUdid: 'chosen-device'});
    expect(wrongPrepareField.issues?.[0].path).toEqual(['udid']);
    expect((await prepare['~standard'].validate({udid: 'chosen-device', platform: 'IOS'})).issues?.[0].message).toMatch(
      /ios|tvos/,
    );

    expect((await session['~standard'].validate({action: 'create'})).issues).toBeUndefined();
    expect((await session['~standard'].validate({action: 'list'})).issues).toBeUndefined();
  });

  test('returns useful FastMCP caller-visible validation errors without executing invalid calls', async () => {
    await withMcpClient(async (client) => {
      const invalidCalls = [
        ['select_device', {platform: 'IOS', iosDeviceType: 'simulator'}, /Invalid option.*ios.*android/i],
        ['select_device', {platform: 'ios'}, /iosDeviceType/i],
        ['prepare_ios_simulator', {deviceUdid: 'chosen-device'}, /expected string/i],
      ] as const;

      for (const [name, args, expected] of invalidCalls) {
        const tool = registerContractTools().find((candidate) => candidate.name === name);
        expect(tool).toBeDefined();
        const validation = await getParameters(tool!)['~standard'].validate(args);
        expect(validation.issues?.[0].message).toMatch(expected);
      }

      const missingCreatePlatform = await client.callTool({
        name: 'appium_session_management',
        arguments: {action: 'create'},
      });
      expect(missingCreatePlatform.isError).toBe(true);
      expect(missingCreatePlatform.content).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'text',
            text: expect.stringMatching(/platform is required for create action/i),
          }),
        ]),
      );

      expect(mockAndroidDevices).not.toHaveBeenCalled();
      expect(mockIOSDevices).not.toHaveBeenCalled();
    });
  });

  test('allows a non-create session action without platform through the MCP boundary', async () => {
    await withMcpClient(async (client) => {
      const result = await client.callTool({name: 'appium_session_management', arguments: {action: 'list'}});
      expect(result.isError).not.toBe(true);
      expect(result.content).toEqual(
        expect.arrayContaining([expect.objectContaining({type: 'text', text: 'No active sessions found.'})]),
      );
    });
  });
});
