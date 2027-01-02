import {describe, expect, jest, test} from '@jest/globals';

const driverState = {deleted: false, interactions: 0};
class MockDriver {
  async createSession() {
    return ['local-session', {}];
  }
  async updateSettings(_settings: Record<string, unknown>) {}
  async getPageSource() {
    driverState.interactions += 1;
    return '<App/>';
  }
  async deleteSession() {
    driverState.deleted = true;
  }
}
jest.unstable_mockModule('appium-uiautomator2-driver', () => ({AndroidUiautomator2Driver: class {}}));
jest.unstable_mockModule('appium-xcuitest-driver', () => ({
  XCUITestDriver: class XCUITestDriver extends MockDriver {},
}));
jest.unstable_mockModule('webdriver', () => ({
  CommandRuntimeOptions: class {},
  default: {newSession: jest.fn(), attachToSession: jest.fn()},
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
jest.unstable_mockModule('../../devicemanager/adb-manager', () => ({ADBManager: {getInstance: jest.fn()}}));
jest.unstable_mockModule('../../devicemanager/ios-manager', () => ({
  IOSManager: {
    getInstance: () => ({
      listSimulators: async () => [{udid: 'assigned', name: 'iPhone', state: 'Booted', simulatorPlatform: 'ios'}],
      getDevicesByType: async () => [{udid: 'assigned'}],
    }),
  },
}));
const {default: registerTools} = await import('../../tools/index.js');

// Update this list when a tool is added, removed, or renamed.
const EXPECTED_TOOL_NAMES = [
  'select_device',
  'appium_session_management',
  'appium_mobile_device_control',
  'appium_geolocation',
  'appium_mobile_device_info',
  'appium_mobile_file',
  'appium_driver_settings',
  'prepare_ios_simulator',
  'appium_prepare_ios_real_device',
  'appium_gesture',
  'appium_drag_and_drop',
  'appium_perform_actions',
  'appium_find_element',
  'appium_find_elements',
  'appium_mobile_press_key',
  'appium_set_value',
  'appium_mobile_keyboard',
  'appium_get_text',
  'appium_get_element_attribute',
  'appium_mobile_clipboard',
  'appium_get_active_element',
  'appium_get_page_source',
  'appium_orientation',
  'appium_alert',
  'appium_screenshot',
  'appium_get_window_size',
  'appium_screen_recording',
  'appium_app_lifecycle',
  'appium_mobile_permissions',
  'appium_context',
  'generate_locators',
  'appium_generate_tests',
  // appium_ai is intentionally absent — gated by AI_VISION_ENABLED env var
];

function register() {
  const definitions = new Map<string, any>();
  registerTools({sessions: [], addTool: (definition: any) => definitions.set(definition.name, definition)} as any);
  return definitions;
}

describe('registered MCP tools', () => {
  test('matches expected tool names and omits retired session-binding arguments', () => {
    const definitions = register();
    expect([...definitions.keys()].sort()).toEqual([...EXPECTED_TOOL_NAMES].sort());
    for (const definition of definitions.values()) {
      const shape = definition.parameters?.shape ?? {};
      expect(shape.effortToken).toBeUndefined();
      expect(shape.worktree).toBeUndefined();
      expect(shape.operationId).toBeUndefined();
    }
  });

  test('runs local prepare, create, interaction, and delete through registered wrappers without credentials', async () => {
    driverState.deleted = false;
    driverState.interactions = 0;
    const definitions = register();
    const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', {configurable: true, value: 'darwin'});
    try {
      const prepared = await definitions.get('prepare_ios_simulator').execute({udid: 'assigned', skipWda: true}, {});
      expect(JSON.parse(prepared.content[0].text).ready).toBe(true);
      const created = await definitions.get('appium_session_management').execute(
        {
          action: 'create',
          platform: 'ios',
          capabilities: '{"appium:udid":"assigned"}',
        },
        {},
      );
      expect(created.content.find((block: any) => block.type === 'text')?.text).not.toContain(
        'Failed to create session',
      );
      const interacted = await definitions.get('appium_get_page_source').execute({}, {});
      expect(interacted.content[0].text).toContain('<App/>');
      const deleted = await definitions.get('appium_session_management').execute({action: 'delete'}, {});
      expect(deleted.isError).not.toBe(true);
      expect(driverState.interactions).toBe(1);
      expect(driverState.deleted).toBe(true);
    } finally {
      if (platformDescriptor) {
        Object.defineProperty(process, 'platform', platformDescriptor);
      }
    }
  });
});

test('masks invocation logs before the original tool error is rethrown', async () => {
  const {log} = await import('../../logger.js');
  const info = jest.spyOn(log, 'info').mockImplementation(() => {});
  const error = jest.spyOn(log, 'error').mockImplementation(() => {});
  try {
    type Probe = {name: string; execute: (args: {sessionId: string}) => Promise<unknown>};
    const tools = new Map<string, Probe>();
    const server = {
      addTool(tool: Probe) {
        tools.set(tool.name, tool);
      },
    };
    registerTools(server as any, false, (text) => text.replaceAll('private', '[hidden]'));
    server.addTool({
      name: 'probe',
      async execute({sessionId}) {
        throw new Error(sessionId);
      },
    });
    await expect(tools.get('probe')?.execute({sessionId: 'private'})).rejects.toThrow('private');
    expect(info).toHaveBeenCalledWith('[TOOL START] probe', {sessionId: '[hidden]'});
    expect(info).toHaveBeenCalledWith(expect.stringContaining('"sessionId":"[hidden]"'));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Error: [hidden]'));
    expect(JSON.stringify([info.mock.calls, error.mock.calls])).not.toContain('private');
  } finally {
    info.mockRestore();
    error.mockRestore();
  }
});

test('protects caught driver errors before a handler returns them as text', async () => {
  const {toolErrorMessage} = await import('../../utils/sensitive.js');
  type Probe = {name: string; execute: () => Promise<string>};
  const tools = new Map<string, Probe>();
  const server = {addTool: (tool: Probe) => tools.set(tool.name, tool)};
  registerTools(server as any, false, (text) => text.replaceAll('p@ss word123', '[secret:QA_PASSWORD]'));
  server.addTool({
    name: 'probe',
    async execute() {
      await Promise.resolve();
      return toolErrorMessage(new Error('request https://alice:p@ss word123@hub.test failed'));
    },
  });
  await expect(tools.get('probe')?.execute()).resolves.toBe('[REDACTED]');
});

test('filters internal logger arguments for each concurrent tool call', async () => {
  const {log} = await import('../../logger.js');
  const sink = jest.spyOn(log.unwrap(), 'info').mockImplementation(() => {});
  try {
    const run = async (label: string) => {
      type Probe = {name: string; execute: () => Promise<unknown>};
      const tools = new Map<string, Probe>();
      const server = {
        addTool(tool: Probe) {
          tools.set(tool.name, tool);
        },
      };
      registerTools(server as any, false, (text) => text.replaceAll('pass"word', label).replaceAll('private', label));
      server.addTool({
        name: 'probe',
        async execute() {
          await Promise.resolve();
          log.info('internal private', {note: 'pass"word'}, new Error('private'));
          return 'ok';
        },
      });
      return tools.get('probe')?.execute();
    };
    await Promise.all([run('A'), run('B')]);
    for (const label of ['A', 'B']) {
      expect(sink).toHaveBeenCalledWith(
        'appium-mcp',
        'internal ' + label,
        {note: label},
        expect.stringContaining('Error: ' + label),
      );
    }
    log.info('outside private');
    expect(sink).toHaveBeenCalledWith('appium-mcp', 'outside private');
  } finally {
    sink.mockRestore();
  }
});
