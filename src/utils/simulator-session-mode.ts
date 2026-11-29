import {createRequire} from 'node:module';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

import {Simctl} from 'node-simctl';

export type SimulatorPlatform = 'ios' | 'tvos';

type DriverSimulator = {
  isRunning(): Promise<boolean>;
  isUIClientRunning(): Promise<boolean>;
};

async function getDriverSimulator(udid: string, platform: SimulatorPlatform): Promise<DriverSimulator> {
  // Resolve from XCUITest, not from this server: npm can install different
  // simulator library versions at those two locations.
  const requireFromDriver = createRequire(import.meta.resolve('appium-xcuitest-driver/package.json'));
  const manifest = requireFromDriver.resolve('appium-ios-simulator/package.json');
  const {main} = requireFromDriver(manifest) as {main: string};
  const {getSimulator} = await import(pathToFileURL(resolve(dirname(manifest), main)).href) as {
    getSimulator(udid: string, options: {platform: string; checkExistence: boolean}): Promise<DriverSimulator>;
  };
  return await getSimulator(udid, {platform: platform === 'tvos' ? 'tvOS' : 'iOS', checkExistence: false});
}

/** Boot only this target if needed, and wait even when simctl already says Booted. */
export async function prepareSimulatorSessionMode(udid: string, platform: SimulatorPlatform, requested?: unknown): Promise<boolean> {
  const simctl = new Simctl();
  simctl.udid = udid;
  await simctl.startBootMonitor({timeout: 120_000, shouldPreboot: true});
  return await checkSimulatorSessionMode(udid, platform, requested);
}

/** Read-only preflight; the UI client can still change externally after this check. */
export async function checkSimulatorSessionMode(udid: string, platform: SimulatorPlatform, requested?: unknown): Promise<boolean> {
  if (requested !== undefined && typeof requested !== 'boolean') {
    throw new Error('appium:isHeadless must be a boolean for managed simulator WDA.');
  }
  const simulator = await getDriverSimulator(udid, platform);
  if (!(await simulator.isRunning())) {
    throw new Error(`Simulator ${udid} is not running; prepare the simulator again before attaching to managed WDA.`);
  }
  const isHeadless = !(await simulator.isUIClientRunning());
  if (requested !== undefined && requested !== isHeadless) {
    throw new Error(
      `Managed simulator ${udid} requires appium:isHeadless=${isHeadless} in the current host UI state; requested ${requested}. ` +
      'Restore the matching simulator UI client state, or release the session and prepare again. No UI transition was attempted.',
    );
  }
  return isHeadless;
}
