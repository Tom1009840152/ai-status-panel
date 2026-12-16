'use strict';

// Selected parsers from hyukjunlim/ttokttok-pet @ 7d94a71a465c183d6d7e4a96cbd51c00d3def109
// MIT © 2026 hyukjunlim. See ../third_party/ttokttok-pet/LICENSE.
// Only parsing primitives are used. No app startup, shell, IPC, remote or write handlers.
const REPLY_OPEN = '<send_user_message_question_reply>';
const REPLY_CLOSE = '</send_user_message_question_reply>';

function turnIdOf(p) {
  const id = p.turn_id ?? p.internal_chat_message_metadata_passthrough?.turn_id;
  return typeof id === 'string' ? id : null;
}

function answeredQuestions(content) {
  if (!Array.isArray(content) || content.length !== 1 || typeof content[0]?.text !== 'string') return [];
  const text = content[0].text.trim();
  if (!text.startsWith(REPLY_OPEN) || !text.endsWith(REPLY_CLOSE)) return [];
  try {
    const replies = JSON.parse(text.slice(REPLY_OPEN.length, -REPLY_CLOSE.length));
    return (Array.isArray(replies) ? replies : [replies]).map((r) => r?.questionItemId).filter((id) => typeof id === 'string');
  } catch {
    return [];
  }
}

const LOG_LINE_RE = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:[.,](\d{1,3}))? \[\w+\] (.*)$/;
const LOG_EVENTS = [
  // A prompt handed to the session's CLI. The app logs the "Mapping" line for every prompt it
  // passes on (including ones it doesn't log as "Sending message", such as queued prompts).
  [/^Sending message to session (?<session>local_[\w-]+)/, 'start'],
  [/^Mapping internal session (?<session>local_[\w-]+) to CLI session/, 'start'],
  // The first reply after the app (re)started a session's CLI for a prompt. ("Starting local
  // session" itself also appears for pre-warmed sessions and rewinds, which don't run a turn.)
  [/^\[CCD start-timing\] (?<session>local_[\w-]+)\b(?:.*?\btotal_to_assistant=(?<ms>\d+)ms)?/, 'start'],
  [/^\[CCD CycleHealth\] (?:un)?healthy cycle for (?<session>local_[\w-]+)/, 'end'],
  [/^\[Stop hook\] Query completed for session (?<session>local_[\w-]+)/, 'end'],
  [/^Session (?<session>local_[\w-]+) query iterator completed/, 'end'],
  // Claude stops to ask you something (AskUserQuestion, ExitPlanMode) or for permission to use a
  // tool, and later you answer, or the question is withdrawn (you stopped the turn, say). Both
  // name only the request. The app asks its own questions the same way.
  [/^Emitted tool permission request (?<request>[\w-]+) for (?<tool>\S+) in session (?<session>local_[\w-]+)/, 'ask'],
  [/^Received permission response for (?<request>[\w-]+)/, 'answer'],
  [/^Permission request (?<request>[\w-]+) for \S+ aborted/, 'answer'],
  // Every copy of the app logs its start, and a second one (started by a claude:// link) then
  // says it isn't the main one and quits.
  [/^Starting app\b/, 'launch'],
  [/^Not main instance\b/, 'second'],
];

// "2026-09-24 23:47:34 [info] Sending message to session local_…" (local time)
function parseLogLine(line) {
  const m = LOG_LINE_RE.exec(line.trimEnd());
  if (!m) return null;
  for (const [re, kind] of LOG_EVENTS) {
    const e = re.exec(m[8]);
    if (!e) continue;
    const g = e.groups ?? {};
    const at = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6], Number((m[7] || '').padEnd(3, '0'))).getTime();
    const event = { kind, sessionId: g.session ?? null, at: at - (Number(g.ms) || 0) };
    if (g.request) event.requestId = g.request;
    if (g.tool) event.tool = g.tool;
    return event;
  }
  return null;
}

module.exports = { parseLogLine, turnIdOf, answeredQuestions };
