import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

/** Match the driver's UI-mode detection without booting, shutting down or opening a simulator. */
export async function simulatorIsHeadless(udid: string, platform: 'ios' | 'tvos'): Promise<boolean> {
  const require = createRequire(import.meta.url);
  const driverRequire = createRequire(require.resolve('appium-xcuitest-driver/package.json'));
  const {getSimulator} = await import(pathToFileURL(driverRequire.resolve('appium-ios-simulator')).href) as {
    getSimulator(udid: string, options: {platform: string; checkExistence: boolean}): Promise<{
      isUIClientRunning(): Promise<boolean>;
    }>;
  };
  const simulator = await getSimulator(udid, {platform: platform === 'tvos' ? 'tvOS' : 'iOS', checkExistence: false});
  return !(await simulator.isUIClientRunning());
}
