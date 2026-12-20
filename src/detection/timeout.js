const TIMEOUT_LABEL = String.raw`time[\s-]?outs?`;
const COUNT_SUFFIX = String.raw`(?:count|number|qty|quantity)`;
const NUMBER = String.raw`(\d+)(?![\d.])`;
const CORE_TIMEOUT_PATTERN = /\bcore\s+timeouts?\s*[:=#-]\s*(\d+)(?![\d.])/gi;

const COUNT_PATTERNS = [
  new RegExp(
    String.raw`\b${TIMEOUT_LABEL}\b(?:\s+(?:notification|event|error)s?)?\s+${COUNT_SUFFIX}\s*(?:is\s*)?[:=#-]?\s*${NUMBER}`,
    'i',
  ),
  new RegExp(
    String.raw`\b${TIMEOUT_LABEL}\b\s*(?:alert|notification|message)?\s*[:=#-]\s*${NUMBER}`,
    'i',
  ),
  new RegExp(
    String.raw`\b${COUNT_SUFFIX}\s+of\s+${TIMEOUT_LABEL}\b\s*[:=#-]?\s*${NUMBER}`,
    'i',
  ),
  new RegExp(
    String.raw`\b${NUMBER}\s+${TIMEOUT_LABEL}\b(?:\s+(?:alerts?|events?|errors?|occurred|detected|received))?(?=\s*(?:$|[.!?,;]))`,
    'i',
  ),
];

function extractTimeoutCount(message) {
  if (typeof message !== 'string') {
    throw new TypeError('message must be a string');
  }

  for (const pattern of COUNT_PATTERNS) {
    const match = pattern.exec(message);
    if (match) {
      return Number(match[1]);
    }
  }

  return null;
}

function detectTimeoutAlert(message) {
  if (typeof message !== 'string') {
    throw new TypeError('message must be a string');
  }

  const coreTimeouts = Array.from(
    message.matchAll(CORE_TIMEOUT_PATTERN),
    (match) => Number(match[1]),
  );
  if (coreTimeouts.length > 0) {
    const count = Math.max(...coreTimeouts);
    return {
      count,
      shouldAlarm: count >= 10,
    };
  }

  const count = extractTimeoutCount(message);
  if (count === null) {
    return null;
  }

  return {
    count,
    shouldAlarm: count >= 10,
  };
}

module.exports = { detectTimeoutAlert, extractTimeoutCount };
