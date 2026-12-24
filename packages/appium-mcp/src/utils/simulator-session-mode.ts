import {createRequire} from 'node:module';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

/** Resolve the driver's actual simulator dependency, whose root is import-only. */
export function simulatorModuleUrl(): string {
  const require = createRequire(import.meta.url);
  const driverRequire = createRequire(require.resolve('appium-xcuitest-driver/package.json'));
  const manifest = driverRequire.resolve('appium-ios-simulator/package.json');
  const {main} = driverRequire(manifest) as {main: string};
  return pathToFileURL(resolve(dirname(manifest), main)).href;
}

/** Match the driver's UI-mode detection without booting, shutting down or opening a simulator. */
export async function simulatorIsHeadless(udid: string, platform: 'ios' | 'tvos'): Promise<boolean> {
  const {getSimulator} = (await import(simulatorModuleUrl())) as {
    getSimulator(
      udid: string,
      options: {platform: string; checkExistence: boolean},
    ): Promise<{
      isUIClientRunning(): Promise<boolean>;
    }>;
  };
  const simulator = await getSimulator(udid, {platform: platform === 'tvos' ? 'tvOS' : 'iOS', checkExistence: false});
  return !(await simulator.isUIClientRunning());
}
