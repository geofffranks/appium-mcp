import type {ContentResult} from 'fastmcp';

import {getSessionId, getSessionInfo, isRemoteDriverSession, listSessions} from '../../session-store.js';
import {redactUrlCredentials} from '../../utils/sensitive.js';
import {textResult} from '../tool-response.js';

export async function listSessionsAction(): Promise<ContentResult> {
  const sessions = listSessions();
  const activeSessionId = getSessionId();
  const rows = sessions.map(({sessionId, ownership, platform}) => {
    const info = getSessionInfo(sessionId)!;
    return {
      sessionId,
      driver: info.driver.constructor.name,
      ownership,
      platform: platform === null ? null : redactUrlCredentials(String(platform)),
      remote: !!info.remoteServerUrl || isRemoteDriverSession(info.driver),
      deviceType: info.metadata.deviceType,
      udid: info.metadata.udid,
    };
  });

  const sessionSummary = sessions
    .map((session, index) => {
      const {driver} = rows[index];
      return `${index + 1}. sessionId=${session.sessionId}${session.isActive ? ' (active)' : ''}\n   driverInstance=${driver}, ownership=${session.ownership}, platform=${session.platform}, automationName=${session.automationName}, deviceName=${session.deviceName}, currentContext=${session.currentContext}`;
    })
    .join('\n');

  const text =
    sessions.length === 0
      ? 'No active sessions found.'
      : `Active session: ${activeSessionId || 'Unknown'}\nSelect with: action=select { "sessionId": "..." }\n\nSessions:\n${sessionSummary}`;
  const structuredContent = {sessions: rows};
  // Gateways that do not forward structuredContent can still relay the JSON block.
  return {
    content: [
      ...textResult(redactUrlCredentials(text)).content,
      {type: 'text', text: JSON.stringify(structuredContent)},
    ],
    structuredContent,
  };
}
