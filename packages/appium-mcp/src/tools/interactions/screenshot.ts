import {fs} from '@appium/support';
import type {ContentResult, FastMCP} from 'fastmcp';
import {z} from 'zod';

import {adapterFor} from '../../drivers/adapter.js';
import {SCREENSHOT_VIEWER_URI} from '../../resources/screenshot-viewer.js';
import {elementUUIDScheme} from '../../schema.js';
import {clientSupportsMcpApps, isMcpAppsEnabled} from '../../ui/mcp-apps.js';
import {imageUtil} from '../../utils/image.js';
import {resolveScreenshotDir} from '../../utils/paths.js';
import {saveScreenshotFile} from '../../utils/screenshot-file.js';
import {resolveDriver, textResult, errorResult, toolErrorMessage} from '../tool-response.js';

export {resolveScreenshotDir};

export interface ScreenshotDeps {
  mkdir: (dirPath: string, options?: {recursive?: boolean}) => Promise<unknown>;
  resolveScreenshotDir: typeof resolveScreenshotDir;
  dateNow: () => number;
  saveFile: typeof saveScreenshotFile;
}

const defaultDeps: ScreenshotDeps = {
  mkdir: async (dirPath) => await fs.mkdirp(dirPath),
  resolveScreenshotDir,
  dateNow: () => Date.now(),
  saveFile: saveScreenshotFile,
};

export async function executeScreenshot(opts: {
  deps?: ScreenshotDeps;
  elementId?: string;
  maxWidth?: number;
  returnRawBase64?: boolean;
  sessionId?: string;
  useMcpApps?: boolean;
}): Promise<ContentResult> {
  const {deps = defaultDeps, elementId, maxWidth, returnRawBase64, sessionId, useMcpApps = false} = opts;

  const resolved = await resolveDriver(sessionId);
  if (!resolved.ok) {
    return resolved.result;
  }
  const {driver} = resolved;

  try {
    const screenshotBase64 = await adapterFor(driver).getScreenshot(elementId);

    const originalBuffer = Buffer.from(screenshotBase64, 'base64');

    let screenshotBuffer: Buffer = originalBuffer;
    let displayBase64 = screenshotBase64;
    if (maxWidth !== undefined) {
      const sharp = imageUtil.requireSharp();
      const metadata = await sharp(originalBuffer).metadata();
      if (metadata.width !== undefined && metadata.width > maxWidth) {
        const resizedBuffer = await sharp(originalBuffer).resize({width: maxWidth}).png().toBuffer();
        screenshotBuffer = Buffer.from(resizedBuffer);
        displayBase64 = screenshotBuffer.toString('base64');
      }
    }

    // Explicit manual callers can request an inline image when the server file
    // is not reachable. Saved-mode responses never include image bytes in content.
    if (returnRawBase64) {
      return {
        content: [
          {
            type: 'image',
            data: displayBase64,
            mimeType: 'image/png',
          },
        ],
      };
    }

    if (
      screenshotBuffer.length < 8 ||
      !screenshotBuffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ) {
      throw new Error('Captured screenshot is not a PNG image');
    }

    const timestamp = deps.dateNow();
    const screenshotDir = deps.resolveScreenshotDir();
    await deps.mkdir(screenshotDir, {recursive: true});

    const {filepath, sha256} = await deps.saveFile(screenshotDir, timestamp, screenshotBuffer);
    const textResponse = textResult(
      `Screenshot saved successfully. filepath=${filepath}; mimeType=image/png; width=${screenshotBuffer.readUInt32BE(16)}; height=${screenshotBuffer.readUInt32BE(20)}; bytes=${screenshotBuffer.length}; sha256=${sha256}`,
    );

    // MCP Apps keeps structuredContent available to the viewer without adding
    // base64 image data to model content. Other clients receive bounded metadata.
    if (useMcpApps) {
      return {
        ...textResponse,
        structuredContent: {
          screenshot: {
            data: displayBase64,
            mimeType: 'image/png',
            filepath,
          },
        },
      };
    }

    return textResponse;
  } catch (err: unknown) {
    return errorResult(`Failed to take screenshot. err: ${toolErrorMessage(err)}`);
  }
}

const screenshotSchema = z.object({
  elementUUID: elementUUIDScheme.optional().describe('Capture this element; omit for the full screen.'),
  maxWidth: z.number().optional().describe('Resize to at most this width in pixels, preserving aspect ratio.'),
  returnRawBase64: z
    .boolean()
    .default(false)
    .describe(
      'Return inline PNG instead of saving, for explicit manual use when the server file is inaccessible. ' +
        'LLMs must keep false and use the saved path.',
    ),
  sessionId: z.string().optional().describe('Session ID; defaults to the active session.'),
});

export default function screenshot(server: FastMCP): void {
  const mcpAppsEnabled = isMcpAppsEnabled();
  server.addTool({
    name: 'appium_screenshot',
    description: 'Take a screenshot and save as PNG. Optionally provide elementUUID to capture only that element.',
    _meta: mcpAppsEnabled ? {ui: {resourceUri: SCREENSHOT_VIEWER_URI}} : undefined,
    parameters: screenshotSchema,
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
    },
    execute: async (
      args: z.infer<typeof screenshotSchema>,
      context: Record<string, unknown> | undefined,
    ): Promise<ContentResult> =>
      executeScreenshot({
        elementId: args.elementUUID,
        maxWidth: args.maxWidth,
        returnRawBase64: args.returnRawBase64,
        sessionId: args.sessionId,
        useMcpApps: mcpAppsEnabled && clientSupportsMcpApps(server, context),
      }),
  });
}
